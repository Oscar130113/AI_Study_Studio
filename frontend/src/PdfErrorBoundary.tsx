import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** 崩溃时的退出回调（返回讲解页） */
  onExit: () => void;
}

interface State {
  error: Error | null;
}

/**
 * PDF 伴读专用错误边界：react-pdf/worker/文本层任何渲染期异常
 * 都被拦在这里，显示明确错误与退出按钮——绝不白屏。
 */
export default class PdfErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: unknown) {
    console.error("[PdfReader] 组件崩溃:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="pdf-error-box tall">
          <p className="pdf-error-title">PDF 伴读遇到问题</p>
          <p className="pdf-error-detail">{this.state.error.message}</p>
          <div className="pdf-error-actions">
            <button className="btn primary" onClick={() => this.setState({ error: null })}>
              重试
            </button>
            <button className="btn ghost" onClick={this.props.onExit}>
              返回讲解
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
