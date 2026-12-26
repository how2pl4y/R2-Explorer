import { expect, test } from "@playwright/test";

test("1017K account menu clears legacy storage and signs out", async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem("r2_explorer_session_token", btoa("old:old"));
		sessionStorage.setItem("r2_explorer_session_token", btoa("old:old"));
	});
	await page.route("**/api/server/config", async (route) => {
		const response = await route.fetch();
		const data = await response.json();
		data.auth = { type: "1017k", username: "passport-admin" };
		await route.fulfill({ response, json: data });
	});
	await page.route("**/auth/csrf", (route) =>
		route.fulfill({ json: { ok: true, data: { csrfToken: "test" } } }),
	);
	await page.route("**/auth/logout", async (route) => {
		expect(route.request().headers()["x-csrf-token"]).toBe("test");
		await route.fulfill({ json: { ok: true, data: { signedOut: true } } });
	});
	await page.route("**/signed-out", (route) =>
		route.fulfill({ body: "Signed out" }),
	);
	await page.goto("/");
	await page.getByRole("button", { name: "passport-admin" }).click();
	await expect(page.getByText("Manage account")).toBeVisible();
	expect(
		await page.evaluate(() =>
			localStorage.getItem("r2_explorer_session_token"),
		),
	).toBeNull();
	await page.getByText("Sign out", { exact: true }).click();
	await expect(page).toHaveURL(/\/signed-out$/);
});
