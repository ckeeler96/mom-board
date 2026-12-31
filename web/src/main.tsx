import "@fontsource-variable/nunito";
import "@fontsource/parisienne/latin-400.css";
import "@fontsource/parisienne/latin-ext-400.css";
import "@fontsource/yeseva-one";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { ApiError } from "./api";
import { App } from "./App";
import { applyLook, checkDay, macIsDark } from "./theme";
import "./styles.css";

applyLook();
macIsDark.addEventListener("change", applyLook);
setInterval(checkDay, 60_000);
document.addEventListener("visibilitychange", checkDay); // a Mac that slept past midnight
const client = new QueryClient({
  defaultOptions: {
    queries: {
      // Coming back to the window refreshes, so the laptop and phone stay in step.
      refetchOnWindowFocus: "always",
      networkMode: "always",
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400),
    },
    mutations: { networkMode: "always" },
  },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
