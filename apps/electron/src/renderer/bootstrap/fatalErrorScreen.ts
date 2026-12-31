import { PRE_REACT_COLORS } from '../constants/preReactColors';

export const showFatalErrorScreen = (rootElement: HTMLElement, error: Error): void => {
  rootElement.innerHTML = `
    <div style="
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      background: ${PRE_REACT_COLORS.bg.loading};
      color: ${PRE_REACT_COLORS.fg.default};
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      padding: 20px;
      text-align: center;
    ">
      <h1 style="color: ${PRE_REACT_COLORS.fg.error}; margin-bottom: 16px;">Something went wrong</h1>
      <p style="color: ${PRE_REACT_COLORS.fg.muted}; margin-bottom: 24px; max-width: 500px;">
        The application encountered an unexpected error. This might be due to a temporary issue.
      </p>
      <pre style="
        background: ${PRE_REACT_COLORS.bg.error};
        padding: 16px;
        border-radius: 8px;
        max-width: 600px;
        overflow: auto;
        font-size: 12px;
        color: ${PRE_REACT_COLORS.fg.error};
        margin-bottom: 24px;
        text-align: left;
      ">${error.message}</pre>
      <button onclick="window.location.reload()" style="
        background: ${PRE_REACT_COLORS.button.primary};
        color: white;
        border: none;
        padding: 12px 24px;
        border-radius: 6px;
        cursor: pointer;
        font-size: 16px;
      ">Reload Application</button>
    </div>
  `;
};
