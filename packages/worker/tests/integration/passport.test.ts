import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { R2Explorer } from "../../src";
import { create1017Key } from "../../vendor/1017k/1017k.js";

const origin = "https://pan.example.com";
const cookie = `__Host-1017s=${"C".repeat(43)}`;
const allPermissions = [
	"files.read",
	"files.write",
	"files.delete",
	"files.metadata",
	"files.share",
	"shares.manage",
];
function setup(role = "admin", permissions: string[] = [], readonly = false) {
	const bindings = {
		...env,
		public: env.MY_TEST_BUCKET_1,
		how2pl4y: env.MY_TEST_BUCKET_2,
		APP_ID: "r2-explorer",
		APP_ORIGIN: origin,
		AUTH_ORIGIN: "https://key.example.com",
		APP_SECRET: "A".repeat(43),
		TX_SECRET: "B".repeat(43),
		AUTH: {
			verifySession: async () => ({
				ok: true,
				data: {
					user: {
						id: "test-id",
						username: "test",
						displayName: "Test",
						avatar: null,
						appId: "r2-explorer",
						role,
						permissions,
						sessionExpiresAt: Math.floor(Date.now() / 1000) + 300,
					},
				},
			}),
		},
		ASSETS: { fetch: async () => new Response("Dashboard") },
	};
	const app = R2Explorer({
		auth1017k: true,
		emailRouting: { targetBucket: "how2pl4y" },
		readonly,
		basicAuth: { username: "old", password: "old" },
	});
	const request = (path: string, init?: RequestInit) =>
		new Request(origin + path, init);
	const fetch = (path: string, init?: RequestInit) =>
		app.fetch(request(path, init), bindings, createExecutionContext());
	return { bindings, request, fetch };
}

describe("1017K application access", () => {
	it("redirects page navigation and rejects anonymous or legacy Basic auth API access", async () => {
		const { fetch } = setup();
		const page = await fetch("/", {
			headers: { "Sec-Fetch-Mode": "navigate" },
		});
		expect(page.status).toBe(303);
		expect(page.headers.get("Location")).toContain(
			"https://key.example.com/authorize",
		);
		const old = await fetch("/api/server/config", {
			headers: { Authorization: `Basic ${btoa("old:old")}` },
		});
		expect(old.status).toBe(401);
		expect((await fetch("/signed-out")).status).toBe(200);
	});
	it("requires a recognized group and CSRF for writes", async () => {
		const { fetch, bindings, request } = setup();
		const headers = { Cookie: cookie };
		for (const group of ["guest", "reader", "Admin", "constructor"]) {
			expect(
				(
					await setup(group, allPermissions).fetch("/api/server/config", {
						headers,
					})
				).status,
			).toBe(403);
			expect((await setup(group).fetch("/", { headers })).status).toBe(403);
		}
		const configResponse = await setup("user").fetch("/api/server/config", {
			headers,
		});
		expect(configResponse.status).toBe(200);
		expect(await configResponse.json()).toMatchObject({
			auth: {
				type: "1017k",
				username: "test",
				role: "user",
				permissions: allPermissions.slice(0, -1),
			},
		});
		const adminConfig = await fetch("/api/server/config", { headers });
		expect(adminConfig.status).toBe(200);
		expect(await adminConfig.json()).toMatchObject({
			auth: { role: "admin", permissions: allPermissions },
		});
		expect((await fetch("/", { headers })).status).toBe(200);
		const path = "/api/buckets/MY_TEST_BUCKET_1/folder";
		expect((await fetch(path, { method: "POST", headers })).status).toBe(403);
		const csrf = await create1017Key(bindings).getCsrfToken(
			request("/", { headers }),
		);
		for (const [requestOrigin, token] of [
			[origin, "incorrect"],
			["https://other.example.com", csrf],
		]) {
			expect(
				(
					await fetch(path, {
						method: "POST",
						headers: {
							...headers,
							Origin: requestOrigin,
							"X-CSRF-Token": token,
						},
					})
				).status,
			).toBe(403);
		}
		const response = await fetch(path, {
			method: "POST",
			headers: {
				...headers,
				Origin: origin,
				"X-CSRF-Token": csrf,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ key: btoa("passport-test-folder") }),
		});
		expect(response.status).toBe(200);
	});
	it("limits discovery, downloads and writes to allowed bindings", async () => {
		const user = setup("user", allPermissions);
		const admin = setup();
		const guest = setup("guest", allPermissions);
		const csrf = await user.fetch("/auth/csrf", {
			headers: { Cookie: cookie },
		});
		const headers = {
			Cookie: cookie,
			Origin: origin,
			"X-CSRF-Token": (await csrf.json<{ data: { csrfToken: string } }>()).data
				.csrfToken,
			"Content-Type": "application/octet-stream",
		};
		const config = await user.fetch("/api/server/config", { headers });
		expect(await config.json()).toMatchObject({
			buckets: [{ name: "public" }],
			config: { emailRouting: false },
		});
		const page = await user.fetch("/0xyr/files/dir?view=1", { headers });
		expect(page.headers.get("Location")).toBe(
			`${origin}/public/files/dir?view=1`,
		);
		const key = btoa("edit.txt");
		for (const bucket of ["public", "how2pl4y"]) {
			const base = `/api/buckets/${bucket}`;
			const upload = `${base}/upload?key=${encodeURIComponent(key)}`;
			for (const client of bucket === "public" ? [guest] : [guest, user]) {
				for (const suffix of ["", `/${key}`, `/${key}/head`])
					expect((await client.fetch(base + suffix, { headers })).status).toBe(
						403,
					);
				expect(
					(
						await client.fetch(upload, {
							method: "POST",
							headers,
							body: "denied",
						})
					).status,
				).toBe(403);
				expect(
					(
						await client.fetch(`${base}/multipart/create`, {
							method: "POST",
							headers,
						})
					).status,
				).toBe(403);
			}
			for (const client of bucket === "public" ? [admin, user] : [admin]) {
				for (const body of ["first", "edited"]) {
					expect(
						(await client.fetch(upload, { method: "POST", headers, body }))
							.status,
					).toBe(200);
					expect(
						await (await client.fetch(`${base}/${key}`, { headers })).text(),
					).toBe(body);
				}
			}
		}
	});
	it("maps ordinary file operations to user and share management to admin", async () => {
		const bucket = "public";
		const base = `/api/buckets/${bucket}`;
		const key = btoa("permission-test.txt");
		await env.MY_TEST_BUCKET_1.put("permission-test.txt", "contents");
		const user = setup("user", ["shares.manage"]);
		const headers = {
			Cookie: cookie,
			Origin: origin,
			"X-CSRF-Token": await create1017Key(user.bindings).getCsrfToken(
				user.request("/", { headers: { Cookie: cookie } }),
			),
			"Content-Type": "application/json",
		};
		expect((await user.fetch(base, { headers })).status).toBe(200);
		const download = await user.fetch(`${base}/${key}`, { headers });
		expect(download.status).toBe(200);
		expect(await download.text()).toBe("contents");
		expect(
			(await user.fetch(`${base}/${key}`, { method: "HEAD", headers })).status,
		).toBe(200);
		expect((await user.fetch(`${base}/shares`, { headers })).status).toBe(403);
		const guest = setup("guest", allPermissions);
		for (const suffix of [
			"/folder",
			"/upload",
			"/copy",
			"/move",
			"/delete",
			"/multipart/create",
			"/multipart/upload",
			"/multipart/complete",
			`/${key}`,
			`/${key}/share`,
		]) {
			expect(
				(await guest.fetch(base + suffix, { method: "POST", headers })).status,
				suffix,
			).toBe(403);
		}
		const writer = setup("user");
		expect(
			(
				await writer.fetch(`${base}/folder`, {
					method: "POST",
					headers,
					body: JSON.stringify({ key: btoa("user-folder") }),
				})
			).status,
		).toBe(200);
		const share = await writer.fetch(`${base}/${key}/share`, {
			method: "POST",
			headers,
			body: "{}",
		});
		expect(share.status).toBe(200);
		const { shareId } = await share.json<{ shareId: string }>();
		expect(
			(
				await user.fetch(`${base}/share/${shareId}`, {
					method: "DELETE",
					headers,
				})
			).status,
		).toBe(403);
		const admin = setup("admin");
		expect((await admin.fetch(`${base}/shares`, { headers })).status).toBe(200);
		expect(
			(
				await admin.fetch(`${base}/share/${shareId}`, {
					method: "DELETE",
					headers,
				})
			).status,
		).toBe(200);
		expect(
			(
				await writer.fetch(`${base}/${key}`, {
					method: "POST",
					headers,
					body: JSON.stringify({
						customMetadata: { group: "user" },
						httpMetadata: {},
					}),
				})
			).status,
		).toBe(200);
		expect(
			(await env.MY_TEST_BUCKET_1.head("permission-test.txt"))?.customMetadata,
		).toEqual({ group: "user" });
		expect(
			(
				await writer.fetch(`${base}/delete`, {
					method: "POST",
					headers,
					body: JSON.stringify({ key }),
				})
			).status,
		).toBe(200);
		expect(await env.MY_TEST_BUCKET_1.head("permission-test.txt")).toBeNull();
		const readonly = setup("admin", [], true);
		expect(
			(await readonly.fetch(`${base}/folder`, { method: "POST", headers }))
				.status,
		).toBe(401);
	});
	it("fails closed when authorization is revoked, the session expires or the center fails", async () => {
		const { fetch, bindings } = setup();
		const headers = { Cookie: cookie };
		const path = "/api/server/config";
		expect((await fetch(path, { headers })).status).toBe(200);
		const verifySession = bindings.AUTH.verifySession;
		for (const [code, status] of [
			["forbidden", 403],
			["unauthenticated", 401],
			["unavailable", 503],
		] as const) {
			Object.assign(bindings.AUTH, {
				verifySession: async () => ({
					ok: false,
					error: { code, message: code },
				}),
			});
			expect((await fetch(path, { headers })).status).toBe(status);
		}
		Object.assign(bindings.AUTH, { verifySession });
		expect((await fetch(path, { headers })).status).toBe(200);
	});
	it("blocks direct access to share metadata through file endpoints", async () => {
		const { fetch, bindings, request } = setup("user");
		const base = "/api/buckets/public";
		const objectKey = ".r2-explorer/sharable-links/secret.json";
		await env.MY_TEST_BUCKET_1.put(objectKey, "{}");
		const key = btoa(objectKey);
		const headers = {
			Cookie: cookie,
			Origin: origin,
			"X-CSRF-Token": await create1017Key(bindings).getCsrfToken(
				request("/", { headers: { Cookie: cookie } }),
			),
			"Content-Type": "application/json",
		};
		expect((await fetch(`${base}/${key}`, { headers })).status).toBe(403);
		expect((await fetch(`${base}/${key}/head`, { headers })).status).toBe(403);
		const listed = await fetch(base, { headers });
		expect(
			(await listed.json<{ objects: { key: string }[] }>()).objects,
		).not.toContainEqual(expect.objectContaining({ key: objectKey }));
		for (const [suffix, body] of [
			["/delete", { key }],
			["/move", { oldKey: key, newKey: btoa("renamed") }],
			["/copy", { sourceKey: key, destinationKey: btoa("copied") }],
			[`/${key}`, { customMetadata: {}, httpMetadata: {} }],
			[`/${key}/share`, {}],
		] as const) {
			expect(
				(
					await fetch(base + suffix, {
						method: "POST",
						headers,
						body: JSON.stringify(body),
					})
				).status,
				suffix,
			).toBe(403);
		}
		expect(
			(
				await fetch(`${base}/upload?key=${encodeURIComponent(key)}`, {
					method: "POST",
					headers: { ...headers, "Content-Type": "application/octet-stream" },
					body: "{}",
				})
			).status,
		).toBe(403);
	});
	it("keeps public share lookup outside the application login", async () => {
		expect((await setup().fetch("/share/nonexistent")).status).toBe(404);
		expect(
			(
				await setup("guest").fetch("/share/nonexistent", {
					headers: { Cookie: cookie },
				})
			).status,
		).toBe(404);
		expect((await setup().fetch("/share/nonexistent/nested")).status).toBe(401);
	});
});
