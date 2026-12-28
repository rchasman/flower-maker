import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "react-oidc-context";
import { oidcConfig } from "./auth/oidcConfig.ts";
import { initKernels } from "./botanical/kernels.ts";
import { App } from "./App";
import { installKeyboardInset } from "./ui/keyboardInset.ts";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/controls.css";
import "./styles/shell.css";

installKeyboardInset();

const root = createRoot(document.getElementById("root")!);
void initKernels().then(
  () => {
    root.render(
      <StrictMode>
        <AuthProvider {...oidcConfig}>
          <App />
        </AuthProvider>
      </StrictMode>,
    );
  },
  () => {
    root.render(
      <p role="alert">
        WebAssembly with SIMD is required to run Flower Maker.
      </p>,
    );
  },
);
