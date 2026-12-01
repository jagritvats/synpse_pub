import { clearStoredAuthToken, storeAuthToken } from "./offline-queue";

function getAuthToken(): string | null {
  // Check if running in a browser environment
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    // Handle server-side or environments without localStorage
    // console.warn("localStorage not available. Returning null.");
    return null;
  }
  const token = localStorage.getItem("authToken");
  // Return stored token or null if none found
  return token || null;
}

function clearAuthSessionStorage(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return;
  }

  localStorage.removeItem("authToken");
  localStorage.removeItem("userData");
  document.cookie =
    "authToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  clearStoredAuthToken().catch(() => {});
}

const IS_PRODUCTION = process.env.NODE_ENV === "production";
const NEXTJS_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || (IS_PRODUCTION ? "" : "http://localhost:3000");
export const EXPRESS_API_BASE_URL =
  process.env.NEXT_PUBLIC_EXPRESS_API_BASE_URL || (IS_PRODUCTION ? "" : "http://localhost:5000");

export function getAuthTokenSafe(): string | null {
  return getAuthToken();
}

interface FetchOptions extends RequestInit {
  includeAuth?: boolean;
  body?: any;
  targetBackend?: "nextjs" | "express"; // Add option to target specific backend
  retryingAfterRefresh?: boolean;
}

/**
 * Custom fetch wrapper to handle base URL, JSON parsing, and authentication.
 */
export const apiClient = async <T = any>(
  endpoint: string,
  options: FetchOptions = {}
): Promise<T> => {
  // Determine target backend: default to nextjs, unless endpoint starts with /auth or /chat
  const isExpressRoute =
    endpoint.startsWith("/auth") ||
    endpoint.startsWith("/chat") ||
    endpoint.startsWith("/activities") ||
    endpoint.startsWith("/api/activities") ||
    endpoint.startsWith("/social") ||
    endpoint.startsWith("/serendipity") ||
    endpoint.startsWith("/admin") ||
    endpoint.startsWith("/notifications") ||
    endpoint.startsWith("/subscription") ||
    endpoint.startsWith("/artifacts") ||
    endpoint.startsWith("/api/dev/companion-thinking") ||
    endpoint.startsWith("/folders") ||
    endpoint.startsWith("/notes") ||
    endpoint.startsWith("/timeline") ||
    endpoint.startsWith("/users") ||
    endpoint.startsWith("/memories") ||
    endpoint.startsWith("/context") ||
    endpoint.startsWith("/user-state") ||
    endpoint.startsWith("/companion-state") ||
    endpoint.startsWith("/ai-parameters") ||
    endpoint.startsWith("/vector-db") ||
    endpoint.startsWith("/telegram") ||
    endpoint.startsWith("/scheduler") ||
    endpoint.startsWith("/action-manager") ||
    endpoint.startsWith("/actions") ||
    endpoint.startsWith("/triggers") ||
    endpoint.startsWith("/notion") ||
    endpoint.startsWith("/plans") ||
    endpoint.startsWith("/waitlist") ||
    endpoint.startsWith("/feedback") ||
    endpoint.startsWith("/account-deletion") ||
    endpoint.startsWith("/health");
  const target =
    options.targetBackend || (isExpressRoute ? "express" : "nextjs");
  const baseUrl =
    target === "express" ? EXPRESS_API_BASE_URL : NEXTJS_API_BASE_URL;

  const {
    includeAuth = true,
    headers = {},
    body,
    retryingAfterRefresh = false,
    ...restOptions
  } = options;

  // Adjust endpoint for Express backend to include /api prefix
  const finalEndpoint =
    target === "express" && !endpoint.startsWith("/api")
      ? `/api${endpoint}`
      : endpoint;

  const fetchHeaders = new Headers(headers);

  // Add Authorization header if requested and token exists
  if (includeAuth) {
    const token = getAuthToken();
    if (token) {
      fetchHeaders.set("Authorization", `Bearer ${token}`);
    }
  }

  // Set Content-Type for JSON body
  let requestBody = body;
  if (body && typeof body === "object" && !(body instanceof FormData)) {
    fetchHeaders.set("Content-Type", "application/json");
    requestBody = JSON.stringify(body);
  }

  const url = `${baseUrl}${finalEndpoint}`;

  try {
    const response = await fetch(url, {
      ...restOptions,
      headers: fetchHeaders,
      body: requestBody,
      credentials: target === "express" ? "include" : restOptions.credentials,
    });

    // Attempt to parse JSON response, handle empty response
    let responseData: T;
    const contentType = response.headers.get("content-type");
    if (
      response.status !== 204 &&
      contentType &&
      contentType.includes("application/json")
    ) {
      responseData = await response.json();
    } else {
      // Handle non-JSON or empty responses appropriately
      responseData = undefined as T;
    }

    if (!response.ok) {
      const errorData = responseData as any;
      const fieldErrors = errorData?.errors?.fieldErrors;
      const fieldErrorSummary =
        fieldErrors && typeof fieldErrors === 'object'
          ? Object.entries(fieldErrors)
              .map(
                ([k, v]) =>
                  `${k}: ${(Array.isArray(v) ? v : [String(v)]).join(', ')}`
              )
              .join('; ')
          : '';
      const baseMessage =
        errorData?.message ||
        errorData?.error ||
        response.statusText ||
        `Request failed with status ${response.status}`;
      const errorMessage = fieldErrorSummary
        ? `${baseMessage} — ${fieldErrorSummary}`
        : baseMessage;
      console.error(`API Error (${response.status}): ${errorMessage}`);

      if (
        response.status === 401 &&
        includeAuth &&
        !retryingAfterRefresh &&
        target === "express" &&
        typeof window !== "undefined" &&
        endpoint !== "/auth/refresh"
      ) {
        try {
          const refreshResponse = await fetch(
            `${EXPRESS_API_BASE_URL}/api/auth/refresh`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ clientType: "web" }),
              credentials: "include",
            }
          );

          if (refreshResponse.ok) {
            const refreshData = await refreshResponse.json();
            if (refreshData?.accessToken) {
              localStorage.setItem("authToken", refreshData.accessToken);
              document.cookie = `authToken=${refreshData.accessToken}; path=/; max-age=${24 * 60 * 60}; SameSite=Lax`;
              storeAuthToken(refreshData.accessToken).catch(() => {});
              if (refreshData.user) {
                localStorage.setItem("userData", JSON.stringify(refreshData.user));
              }

              return apiClient<T>(endpoint, {
                ...options,
                retryingAfterRefresh: true,
              });
            }
          }
        } catch (refreshError) {
          console.error("Token refresh failed:", refreshError);
        }
      }

      // Only auto-redirect for authenticated requests (not login/register)
      if (includeAuth && typeof window !== "undefined") {
        // Handle 401 — clear auth and redirect to login
        // Skip redirect for USER_NOT_FOUND (expired registration) so the verify form can handle it
        if (response.status === 401 && errorData?.code !== "USER_NOT_FOUND") {
          clearAuthSessionStorage();
          window.location.href = "/login";
        }

        // Handle 403 — non-approved user redirect
        if (
          response.status === 403 &&
          (errorData?.status || errorData?.message === "Account not approved")
        ) {
          window.location.href = "/pending-approval";
        }
      }

      const error = new Error(errorMessage) as any;
      error.status = response.status;
      error.response = responseData;
      throw error;
    }

    return responseData;
  } catch (error) {
    console.error(
      `API Fetch Error (${options.method || "GET"} ${url}):`,
      error
    );
    throw error;
  }
};

/**
 * Adds the authentication token to headers for server components
 * @param headers Headers object to modify
 */
export function addAuthToHeaders(headers: Headers): void {
  if (typeof window !== "undefined" && localStorage) {
    const token = localStorage.getItem("authToken");
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
}

/**
 * Helper function to get current auth token for server components
 * This can be used to pass the token to the server in a more explicit way
 */
export function getServerAuthToken(): string | null {
  if (typeof window !== "undefined" && localStorage) {
    return localStorage.getItem("authToken");
  }
  return null;
}

// Example Usage:
// apiClient('/chat/sessions') // GET request with auth
// apiClient('/auth/login', { method: 'POST', body: { email, password }, includeAuth: false })
// apiClient('/user/profile', { method: 'PUT', body: profileData })
