// Login con ArcGIS Online. Nunca guardes usuario/contraseña en el código.
import { config } from "./config.js";

let IdentityManager, OAuthInfo, signedIn = false, notify = () => {};

function setSignedIn(value) {
  signedIn = value;
  notify(value);
}

export async function initAuth(onChange) {
  notify = onChange;
  [IdentityManager, OAuthInfo] = await $arcgis.import([
    "@arcgis/core/identity/IdentityManager.js",
    "@arcgis/core/identity/OAuthInfo.js"
  ]);
  if (config.oauthAppId) {
    IdentityManager.registerOAuthInfos([new OAuthInfo({
      appId: config.oauthAppId, portalUrl: config.portalUrl, popup: true,
      popupCallbackUrl: location.origin + location.pathname.replace(/[^/]*$/, "") + "oauth-callback.html"
    })]);
  }
  // Detecta cualquier inicio de sesión, también el que aparece al activar una capa protegida
  IdentityManager.on("credential-create", () => setSignedIn(true));
  try {
    await IdentityManager.checkSignInStatus(config.portalUrl + "/sharing");
    setSignedIn(true);
  } catch {
    setSignedIn(false);
  }
}

export async function toggleLogin() {
  if (signedIn) {
    IdentityManager.destroyCredentials();
    setSignedIn(false);
    return;
  }
  await IdentityManager.getCredential(config.portalUrl + "/sharing");
  setSignedIn(true);
}
