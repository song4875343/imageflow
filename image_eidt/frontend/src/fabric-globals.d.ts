declare const fabric: any;

interface PyWebViewAPI {
  [method: string]: (...args: any[]) => Promise<any>;
}

interface Window {
  pywebview?: {
    api: PyWebViewAPI;
  };
}
