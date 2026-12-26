import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { R2Explorer } from "../../src";
import { create1017Key } from "../../vendor/1017k/1017k.js";

const origin = "https://pan.example.com";
const cookie = `__Host-1017s=${"C".repeat(43)}`;
function setup(role = "admin") {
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
						permissions: [],
						sessionExpiresAt: Math.floor(Date.now() / 1000) + 300,
					},
				},
			}),
		},
		ASSETS: { fetch: async () => new Response("Dashboard") },
	};
	const app = R2Explorer({
		auth1017k: true,
		readonly: false,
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
	it("only permits admins and requires CSRF for writes", async () => {
		const { fetch, bindings, request } = setup();
		const headers = { Cookie: cookie };
		expect(
			(await setup("reader").fetch("/api/server/config", { headers })).status,
		).toBe(403);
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
	it("keeps public share lookup outside the application login", async () => {
		expect((await setup().fetch("/share/nonexistent")).status).toBe(404);
	});
});
