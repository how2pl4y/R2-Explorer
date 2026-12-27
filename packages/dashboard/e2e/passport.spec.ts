import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";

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
		data.auth = {
			type: "1017k",
			username: "passport-admin",
			role: "admin",
			permissions: [
				"files.read",
				"files.write",
				"files.delete",
				"files.metadata",
				"files.share",
				"shares.manage",
			],
		};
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
	await expect(page.getByText("Permission group · admin")).toBeVisible();
	await expect(page.getByText("Manage account")).toBeVisible();
	expect(
		await page.evaluate(() =>
			localStorage.getItem("r2_explorer_session_token"),
		),
	).toBeNull();
	await page.getByText("Sign out", { exact: true }).click();
	await expect(page).toHaveURL(/\/signed-out$/);
});

test("1017K user group sees ordinary file actions and no share administration", async ({
	page,
	request,
}) => {
	const filename = "passport-permissions.txt";
	await uploadFile(request, filename, "permission test");
	try {
		await page.route("**/api/server/config", async (route) => {
			const response = await route.fetch();
			const data = await response.json();
			data.auth = {
				type: "1017k",
				username: "passport-user",
				role: "user",
				permissions: [
					"files.read",
					"files.write",
					"files.delete",
					"files.metadata",
					"files.share",
				],
			};
			await route.fulfill({ response, json: data });
		});
		await page.goto(`/${BUCKET}/files`);
		await expect(
			page.getByRole("cell", { name: filename, exact: true }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Read only" })).toHaveCount(
			0,
		);
		await expect(
			page.getByRole("button", { name: "New", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Manage Shares" }),
		).toHaveCount(0);
		await page
			.getByRole("cell", { name: filename, exact: true })
			.click({ button: "right" });
		const menu = page.locator(".q-menu");
		await expect(menu.getByText("Download")).toBeVisible();
		for (const action of [
			"Rename",
			"Duplicate",
			"Update Metadata",
			"Create Share Link",
			"Delete",
		]) {
			await expect(menu.getByText(action, { exact: true })).toBeVisible();
		}
		await menu.getByText("Open", { exact: true }).click();
		await expect(
			page.getByText("permission test", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "edit", exact: true }),
		).toBeVisible();
	} finally {
		await deleteObject(request, filename);
	}
});
