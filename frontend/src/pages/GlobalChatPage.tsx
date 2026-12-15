/** 全局对话页（路由 /chat）：独立聊天流（不绑定教材）。 */
import { WelcomeHome } from "../WelcomeHome";
import { useMaterials } from "../MaterialsContext";

export default function GlobalChatPage() {
  const { materials, uploading, upload } = useMaterials();
  return (
    <WelcomeHome
      uploading={uploading}
      hasMaterials={materials.length > 0}
      onUpload={(f) => void upload(f)}
      startInChat
    />
  );
}
