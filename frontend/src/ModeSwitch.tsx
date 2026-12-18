/** 回答模式快速切换胶囊：自学 / 辅导（TutorDoc、全局对话输入框附近复用）。 */
import { FluidPill } from "./motion/components";
import { useStudyMode } from "./useStudyMode";

export function ModeSwitch({ onChanged }: { onChanged?: (m: "self" | "tutor") => void }) {
  const { mode, change } = useStudyMode();
  return (
    <FluidPill
      options={[
        { value: "self", label: "自学" },
        { value: "tutor", label: "辅导" },
      ]}
      value={mode}
      onChange={(v) => {
        void change(v as "self" | "tutor");
        onChanged?.(v as "self" | "tutor");
      }}
    />
  );
}
