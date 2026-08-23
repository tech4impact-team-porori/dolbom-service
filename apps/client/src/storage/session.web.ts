export async function getSessionToken() {
  return null;
}

export async function setSessionToken(_token: string) {
  // Web sessions live exclusively in the server-set HttpOnly cookie.
}

export async function clearSessionToken() {
  // Clearing the HttpOnly cookie is the API logout endpoint's responsibility.
}
