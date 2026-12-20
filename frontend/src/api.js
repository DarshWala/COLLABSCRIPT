import { API_URL } from "./lib/config";

async function request(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, options);
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  return data;
}

export function listDocs() {
  console.log("listDocs called");
  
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