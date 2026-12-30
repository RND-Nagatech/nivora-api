export const API_PREFIX = 'api/v1';
export const API_SERVICE = 'nivora-api';
export interface ApiErrorBody {
  error: { code: string; message: string | string[]; requestId: string };
}
export interface ApiSuccess<T> {
  data: T;
}
