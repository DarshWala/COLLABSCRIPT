import { API_URL } from "./lib/config";

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, options);
  } catch {
    const error = new Error(
      "Network error. Check your connection and try again.",
    );
    error.status = 0;
    throw error;
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const error = new Error(
      data?.error || data?.message || `Request failed (${res.status})`,
    );
    error.status = res.status;
    throw error;
  }

  return data;
}

export function listDocs() {  
  return request("/api/docs");
}

export function getDoc(id) {
  return request(`/api/docs/${id}`);
}

export function createDoc(title) {
  return request("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export function renameDoc(id, title) {
  return request(`/api/docs/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export function deleteDoc(id) {
  return request(`/api/docs/${id}`, {
    method: "DELETE",
  });
}