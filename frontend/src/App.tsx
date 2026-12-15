/**
 * 应用入口：MaterialsProvider（全局教材状态）+ RouterProvider（路由）。
 * 页面切换全部由 URL 驱动——前进/后退/刷新天然保持状态。
 */
import { RouterProvider } from "react-router-dom";
import { router } from "./router";
import { MaterialsProvider } from "./MaterialsContext";

export default function App() {
  return (
    <MaterialsProvider>
      <RouterProvider router={router} />
    </MaterialsProvider>
  );
}
