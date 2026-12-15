# ItemVault Static Site (Wasmer Edge)

This folder (`wasmer-static/`) is a zero-build static web version of **ItemVault** configured for **Wasmer Edge** using `wasmer/static-web-server`.

It connects to the same Firebase Firestore database as the Android app (`gen-lang-client-0000494107`, database `ai-studio-android-itemvaul-cab42a9c-70af-446f-962a-1599b81be152`) and also includes **Browser Local Vault** storage (IndexedDB) so you can save item codes and images directly in the browser without logging in.

## Deploy from Windows PowerShell (`wasmer 7.6.0`)

1. Create a Wasmer access token at **https://wasmer.io/settings/access-tokens** (recommended if browser login fails).
2. In PowerShell inside `wasmer-static/`:

```powershell
wasmer login <YOUR_TOKEN>
powershell -ExecutionPolicy Bypass -File .\deploy.ps1
```

Or pass the token directly to the script:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -Token "<YOUR_TOKEN>"
```

## Optional: Enable Google Sign-In on your Wasmer domain

- **Viewing public stores without login** and **Browser Local Vault** work immediately on any URL.
- Shareable direct store links work via `?store=your-store-slug`.
- To allow **Google Sign-In** on your deployed `*.wasmer.app` domain, add your Wasmer domain (for example `itemvault-web-yourusername.wasmer.app`) in **Firebase Console -> Authentication -> Settings -> Authorized domains**.
