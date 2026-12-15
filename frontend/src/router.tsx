/**
 * 路由表（React Router v6 data router）。
 *
 * URL 是导航唯一真相：前进/后退/刷新天然保持状态。
 * 布局路由持久渲染侧边栏，子页面通过 <Outlet> 展示。
 */
import { Suspense, lazy } from "react";
import { Navigate, Outlet, createBrowserRouter, useParams } from "react-router-dom";
import type { Material } from "./types";
import Sidebar from "./Sidebar";
import WelcomeHome from "./WelcomeHome";
import WrongBookPage from "./WrongBookPage";
import { useMaterials } from "./MaterialsContext";

const PlanPage = lazy(() => import("./PlanPage"));
const SettingsPage = lazy(() => import("./SettingsPage"));
const MaterialOverview = lazy(() => import("./pages/MaterialOverview"));
const TutorDocPage = lazy(() => import("./pages/TutorDocPage"));
const PdfReaderPage = lazy(() => import("./pages/PdfReaderPage"));
const GlobalChatPage = lazy(() => import("./pages/GlobalChatPage"));
import { CompanionCard } from "./marketing/CompanionCard";

/** 宣传卡片预览页（Stageshow 式 feature card，/demo-card）。 */
function DemoCardPage() {
  return (
    <div style={{ padding: "48px 24px", background: "var(--theme-bg)" }}>
      <h1 style={{ fontSize: 22, marginBottom: 24, textAlign: "center" }}>教材伴读 · AI 老师边讲边划重点</h1>
      <CompanionCard />
    </div>
  );
}
const ChapterGridPage = lazy(() => import("./pages/ChapterGridPage"));

function PageFallback() {
  return <div className="canvas-empty">加载中…</div>;
}

/** 持久布局：侧边栏（自管理折叠态）+ <Outlet>。 */
function SidebarLayout() {
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="canvas">
        <Outlet />
      </main>
    </div>
  );
}

function ChapterGridPageWrapper({ material }: { material: Material }) {
  return <ChapterGridPage material={material} />;
}

/** 首页（欢迎页）。 */
function HomePage() {
  const { materials, uploading, upload } = useMaterials();
  return (
    <WelcomeHome
      uploading={uploading}
      hasMaterials={materials.length > 0}
      onUpload={(f) => void upload(f)}
    />
  );
}

/** 教材路由元素工厂：materials 就绪后渲染对应页面。 */
function MaterialRoute({ Page }: { Page: React.ComponentType<{ material: Material }> }) {
  const { materials, loading } = useMaterials();
  return <MaterialRouteInner Page={Page} loading={loading} materials={materials} />;
}

function MaterialRouteInner({
  Page,
  loading,
  materials,
}: {
  Page: React.ComponentType<{ material: Material }>;
  loading: boolean;
  materials: Material[];
}) {
  const { id } = useParams();
  const material = materials.find((m) => m.id === Number(id));
  if (loading) return <PageFallback />;
  if (!material) return <Navigate to="/home" replace />;
  return <Page material={material} />;
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: <SidebarLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "home", element: <HomePage /> },
      { path: "chat", element: <Suspense fallback={<PageFallback />}><GlobalChatPage /></Suspense> },
      {
        path: "material/:id",
        element: (
          <Suspense fallback={<PageFallback />}>
            <MaterialRoute Page={(props) => <MaterialOverview material={props.material} />} />
          </Suspense>
        ),
      },
      {
        path: "material/:id/chat",
        element: (
          <Suspense fallback={<PageFallback />}>
            <MaterialRoute Page={(props) => <TutorDocPage material={props.material} />} />
          </Suspense>
        ),
      },
      {
        path: "material/:id/chapter/:chapTitle",
        element: (
          <Suspense fallback={<PageFallback />}>
            <MaterialRoute Page={ChapterGridPageWrapper} />
          </Suspense>
        ),
      },
      {
        path: "material/:id/pdf",
        element: (
          <Suspense fallback={<PageFallback />}>
            <MaterialRoute Page={(props) => <PdfReaderPage material={props.material} />} />
          </Suspense>
        ),
      },
      { path: "wrongbook", element: <WrongBookPage /> },
      { path: "plan", element: <Suspense fallback={<PageFallback />}><PlanPage /></Suspense> },
      { path: "settings", element: <Suspense fallback={<PageFallback />}><SettingsPage /></Suspense> },
      { path: "demo-card", element: <DemoCardPage /> },
      { path: "*", element: <Navigate to="/home" replace /> },
    ],
  },
]);
