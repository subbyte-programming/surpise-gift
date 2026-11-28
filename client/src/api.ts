import axios from 'axios'

export const apiBaseUrl = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '')

export const api = axios.create({ baseURL: apiBaseUrl, withCredentials: true })
