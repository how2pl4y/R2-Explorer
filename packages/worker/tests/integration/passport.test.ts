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
function setup(role = "admin", permissions = allPermissions, readonly = false) {
	const bindings = {
		...env,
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
	it("requires a recognized role, read permission and CSRF for writes", async () => {
		const { fetch, bindings, request } = setup();
		const headers = { Cookie: cookie };
		expect(
			(await setup("reader").fetch("/api/server/config", { headers })).status,
		).toBe(403);
		expect(
			(await setup("admin", []).fetch("/api/server/config", { headers }))
				.status,
		).toBe(403);
		const configResponse = await setup("user", ["files.read"]).fetch(
			"/api/server/config",
			{ headers },
		);
		expect(configResponse.status).toBe(200);
		expect(await configResponse.json()).toMatchObject({
			auth: {
				type: "1017k",
				username: "test",
				role: "user",
				permissions: ["files.read"],
			},
		});
		expect((await fetch("/api/server/config", { headers })).status).toBe(200);
		expect((await fetch("/", { headers })).status).toBe(200);
		const path = "/api/buckets/MY_TEST_BUCKET_1/folder";
		expect((await fetch(path, { method: "POST", headers })).status).toBe(403);
		const csrf = await create1017Key(bindings).getCsrfToken(
			request("/", { headers }),
		);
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
	it("enforces separate permissions on every mutation and admin-only share management", async () => {
		const bucket = "MY_TEST_BUCKET_1";
		const base = `/api/buckets/${bucket}`;
		const key = btoa("permission-test.txt");
		await env.MY_TEST_BUCKET_1.put("permission-test.txt", "contents");
		const reader = setup("user", ["files.read"]);
		const headers = {
			Cookie: cookie,
			Origin: origin,
			"X-CSRF-Token": await create1017Key(reader.bindings).getCsrfToken(
				reader.request("/", { headers: { Cookie: cookie } }),
			),
			"Content-Type": "application/json",
		};
		expect((await reader.fetch(base, { headers })).status).toBe(200);
		const download = await reader.fetch(`${base}/${key}`, { headers });
		expect(download.status).toBe(200);
		expect(await download.text()).toBe("contents");
		expect(
			(await reader.fetch(`${base}/${key}`, { method: "HEAD", headers }))
				.status,
		).toBe(200);
		expect((await reader.fetch(`${base}/shares`, { headers })).status).toBe(
			403,
		);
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
				(await reader.fetch(base + suffix, { method: "POST", headers })).status,
				suffix,
			).toBe(403);
		}
		const writer = setup("user", ["files.read", "files.write"]);
		expect(
			(
				await writer.fetch(`${base}/folder`, {
					method: "POST",
					headers,
					body: JSON.stringify({ key: btoa("user-folder") }),
				})
			).status,
		).toBe(200);
		for (const suffix of ["/delete", "/move", `/${key}`, `/${key}/share`]) {
			expect(
				(await writer.fetch(base + suffix, { method: "POST", headers })).status,
				suffix,
			).toBe(403);
		}
		const restrictedAdmin = setup("admin", ["files.read"]);
		expect(
			(
				await restrictedAdmin.fetch(`${base}/delete`, {
					method: "POST",
					headers,
				})
			).status,
		).toBe(403);
		const sharer = setup("user", [
			"files.read",
			"files.share",
			"shares.manage",
		]);
		expect((await sharer.fetch(`${base}/shares`, { headers })).status).toBe(
			403,
		);
		const share = await sharer.fetch(`${base}/${key}/share`, {
			method: "POST",
			headers,
			body: "{}",
		});
		expect(share.status).toBe(200);
		const { shareId } = await share.json<{ shareId: string }>();
		expect(
			(
				await sharer.fetch(`${base}/share/${shareId}`, {
					method: "DELETE",
					headers,
				})
			).status,
		).toBe(403);
		const admin = setup("admin", ["files.read", "shares.manage"]);
		expect((await admin.fetch(`${base}/shares`, { headers })).status).toBe(200);
		expect(
			(
				await admin.fetch(`${base}/share/${shareId}`, {
					method: "DELETE",
					headers,
				})
			).status,
		).toBe(200);
		const readonly = setup("admin", allPermissions, true);
		expect(
			(await readonly.fetch(`${base}/folder`, { method: "POST", headers }))
				.status,
		).toBe(401);
	});
	it("blocks direct access to share metadata through file endpoints", async () => {
		const { fetch, bindings, request } = setup("user", [
			"files.read",
			"files.write",
			"files.delete",
			"files.metadata",
			"files.share",
		]);
		const base = "/api/buckets/MY_TEST_BUCKET_1";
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
	});
});
