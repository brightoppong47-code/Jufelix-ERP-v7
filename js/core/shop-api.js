export async function shopRequest(body, token) {
  const endpoint = window.JUFELIX_SHOP_API;
  if (!endpoint || !/^https:\/\//.test(endpoint))
    throw new Error(
      "Online order requests are being set up. Please contact Jufelix on WhatsApp to place your order.",
    );
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Could not confirm the request. Please retry.");
  }
  if (!response.ok)
    throw new Error(
      result.error || "Could not confirm the request. Please retry.",
    );
  return result;
}
