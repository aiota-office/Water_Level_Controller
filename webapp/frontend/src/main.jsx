import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import { AuthProvider } from "./auth.jsx";
import { lockZoom, registerServiceWorker } from "./pwa.js";
import { startUpdateWatch } from "./update.js";
import "./styles.css";
import "./styles-dev.css";
import "./styles-tech.css";
import "./styles-library.css";
import "./styles-owner.css";
import "./styles-landing.css";
import "./styles-login.css";
import "./styles-water-bg.css";
import "./styles-admin.css";
import "./styles-smart.css";
import "./styles-control.css";
import "./styles-footer.css";
import "./styles-slogan.css";
import "./styles-compat.css";       // last: plain fallbacks for browsers that are too old for the modern colours

registerServiceWorker();   // installable as a phone / computer app
startUpdateWatch();        // notices when a newer version is on the server (shown in Profile)
lockZoom();                // fixed to the phone's screen: no pinch or double-tap zoom

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <AuthProvider>
      <App />
    </AuthProvider>
  </BrowserRouter>,
);
