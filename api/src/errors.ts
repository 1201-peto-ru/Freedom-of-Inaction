export class HttpError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function badRequest(code: string, message: string): HttpError {
  return new HttpError(400, code, message);
}
export function unauthorized(message = 'ログインが必要です'): HttpError {
  return new HttpError(401, 'unauthorized', message);
}
export function forbidden(code: string, message: string): HttpError {
  return new HttpError(403, code, message);
}
export function notFound(message = '見つかりません'): HttpError {
  return new HttpError(404, 'not_found', message);
}
export function conflict(code: string, message: string): HttpError {
  return new HttpError(409, code, message);
}
