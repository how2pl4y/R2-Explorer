import axios from "axios";
import { boot } from "quasar/wrappers";

// Be careful when using SSR for cross-request state pollution
// due to creating a Singleton instance here;
// If any client changes this (global) instance, it might be a
// good idea to move this instance creation inside of the
// "export default () => {}" function below (which runs individually
// for each client)
let url = window.location.origin;
if (process.env.NODE_ENV === "development") {
	url = process.env.VUE_APP_SERVER_URL || "http://localhost:8787";
}
const api = axios.create({ baseURL: `${url}/api` });
let passportEnabled = false;

export function enablePassport() {
	passportEnabled = true;
	delete api.defaults.headers.common.Authorization;
	localStorage.removeItem("r2_explorer_session_token");
	sessionStorage.removeItem("r2_explorer_session_token");
}

export async function passportCsrf() {
	const { data } = await axios.get("/auth/csrf");
	return data.data.csrfToken;
}

api.interceptors.request.use(async (config) => {
	if (passportEnabled && !["get", "head", "options"].includes(config.method)) {
		config.headers.set("X-CSRF-Token", await passportCsrf());
	}
	return config;
});

api.interceptors.response.use(undefined, (error) => {
	if (
		passportEnabled &&
		error.response?.status === 401 &&
		error.response?.data?.error?.code === "unauthenticated"
	) {
		window.location.assign(
			`/auth/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`,
		);
	}
	return Promise.reject(error);
});

export default boot(({ app }) => {
	// for use inside Vue files (Options API) through this.$axios and this.$api

	app.config.globalProperties.$axios = axios;
	// ^ ^ ^ this will allow you to use this.$axios (for Vue Options API form)
	//       so you won't necessarily have to import axios in each vue file

	app.config.globalProperties.$api = api;
	// ^ ^ ^ this will allow you to use this.$api (for Vue Options API form)
	//       so you can easily perform requests against your app's API
});

export { api };
