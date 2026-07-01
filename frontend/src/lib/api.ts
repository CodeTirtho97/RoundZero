// Axios instance + interceptors.
//
// - request: attach the JWT bearer token from localStorage
// - response: on 401, clear the token and bounce to /login
// `apiErrorMessage` extracts the FastAPI `detail` string for UI display.
import axios from "axios";

import { API_BASE_URL, clearToken, getToken } from "./constants";

export const api = axios.create({ baseURL: API_BASE_URL });

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      clearToken();
      if (window.location.pathname !== "/login") {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

// Pull the FastAPI `detail` (string, or the first validation error's msg) off an axios error.
function fastapiDetail(error: unknown): string | null {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  }
  return null;
}

export type ErrorKind =
  | "offline"
  | "timeout"
  | "auth"
  | "forbidden"
  | "notfound"
  | "ratelimit"
  | "validation"
  | "server"
  | "unknown";

export interface DescribedError {
  kind: ErrorKind;
  status: number | null;
  title: string;
  message: string;
  retryable: boolean;
}

// Classify any thrown error into a friendly, displayable shape — so the UI can show "Can't reach
// the server" vs. "Not found" vs. "Server error" instead of a raw axios string.
export function describeError(error: unknown, fallback = "Something went wrong"): DescribedError {
  const detail = fastapiDetail(error);

  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? null;

    if (!error.response) {
      // No HTTP response came back — network down, CORS, DNS, or a timeout.
      if (error.code === "ECONNABORTED" || /timeout/i.test(error.message)) {
        return { kind: "timeout", status: null, title: "Request timed out", message: "The server took too long to respond. Please try again.", retryable: true };
      }
      return { kind: "offline", status: null, title: "Can't reach the server", message: "Check your internet connection and try again.", retryable: true };
    }

    switch (status) {
      case 401:
        return { kind: "auth", status, title: "Session expired", message: detail ?? "Please sign in again.", retryable: false };
      case 403:
        return { kind: "forbidden", status, title: "Access denied", message: detail ?? "You don't have permission to do that.", retryable: false };
      case 404:
        return { kind: "notfound", status, title: "Not found", message: detail ?? "We couldn't find what you were looking for.", retryable: false };
      case 408:
        return { kind: "timeout", status, title: "Request timed out", message: detail ?? "Please try again.", retryable: true };
      case 429:
        return { kind: "ratelimit", status, title: "Too many requests", message: detail ?? "You're going a bit fast — please wait a moment and retry.", retryable: true };
      case 400:
      case 409:
      case 422:
        return { kind: "validation", status, title: "That didn't work", message: detail ?? fallback, retryable: false };
    }
    if (status !== null && status >= 500) {
      return { kind: "server", status, title: "Server error", message: detail ?? "Something broke on our end. Please try again.", retryable: true };
    }
    return { kind: "unknown", status, title: "Something went wrong", message: detail ?? error.message ?? fallback, retryable: true };
  }

  return { kind: "unknown", status: null, title: "Something went wrong", message: fallback, retryable: true };
}

export function apiErrorMessage(error: unknown, fallback = "Something went wrong"): string {
  return describeError(error, fallback).message;
}
