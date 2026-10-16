import axios, { AxiosInstance, AxiosRequestConfig } from 'axios'
import { requestDeduplication } from './request-deduplication'
import { requestMonitor } from './request-monitor'

/**
 * API 客户端配置
 * 客户端请求通过 Next.js 代理到 optimus-api
 */
const apiClient: AxiosInstance = axios.create({
  baseURL: '/api', // 使用 Next.js 代理路径
  timeout: 10000,
  withCredentials: true, // 支持 cookie
  headers: {
    'Content-Type': 'application/json',
  },
})

// Browser authentication is handled by @mosaic-base/auth-sdk and HttpOnly Cookies.
// Business requests carry the Cookie through the Next proxy; callers decide how to handle 401.

/**
 * GET 请求
 */
export async function get<T = any>(url: string, config?: AxiosRequestConfig) {
  return requestDeduplication.deduplicate(
    url,
    'GET',
    async () => {
      const response = await apiClient.get<T>(url, config);
      return response.data;
    }
  );
}

/**
 * POST 请求
 */
export async function post<T = any>(url: string, data?: any, config?: AxiosRequestConfig) {
  return requestDeduplication.deduplicate(
    url,
    'POST',
    async () => {
      const response = await apiClient.post<T>(url, data, config);
      return response.data;
    },
    data
  );
}

/**
 * PUT 请求
 */
export async function put<T = any>(url: string, data?: any, config?: AxiosRequestConfig) {
  return requestDeduplication.deduplicate(
    url,
    'PUT',
    async () => {
      const response = await apiClient.put<T>(url, data, config);
      return response.data;
    },
    data
  );
}

/**
 * DELETE 请求
 */
export async function del<T = any>(url: string, config?: AxiosRequestConfig) {
  return requestDeduplication.deduplicate(
    url,
    'DELETE',
    async () => {
      const response = await apiClient.delete<T>(url, config);
      return response.data;
    }
  );
}

/**
 * PATCH 请求
 */
export async function patch<T = any>(url: string, data?: any, config?: AxiosRequestConfig) {
  const response = await apiClient.patch<T>(url, data, config)
  return response.data
}

export default apiClient
