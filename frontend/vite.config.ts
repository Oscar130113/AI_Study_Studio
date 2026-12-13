import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 开发时把 /api 请求代理到 FastAPI 后端，前端代码里统一用相对路径 /api，
// 生产部署时可换成真实域名或由反向代理转发。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
