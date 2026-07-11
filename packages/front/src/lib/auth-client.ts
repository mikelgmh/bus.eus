import { createAuthClient } from "better-auth/vue";
import { adminClient } from "better-auth/client/plugins";
import { API_URL } from "./api-url";

export const authClient = createAuthClient({
    baseURL: API_URL,
    plugins: [adminClient()],
});
