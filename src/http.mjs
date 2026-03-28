export class HttpError extends Error {
  constructor(message, status, data, responseText) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.data = data;
    this.responseText = responseText;
  }
}

function tryParseJson(text) {
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function request(url, options = {}) {
  const response = await fetch(url, options);
  const responseText = await response.text();
  const data = tryParseJson(responseText);

  if (!response.ok) {
    const apiMessage =
      data?.message ??
      data?.error ??
      data?.errors?.[0]?.message ??
      response.statusText ??
      "Request failed";

    throw new HttpError(apiMessage, response.status, data, responseText);
  }

  return {
    response,
    data,
    text: responseText
  };
}
