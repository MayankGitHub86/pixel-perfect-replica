# RecruitFlow — Microsoft 365 Setup Guide

This guide walks a company IT administrator through registering the RecruitFlow application in Microsoft Entra ID (formerly Azure Active Directory) and granting the required Microsoft Graph permissions.

---

## Prerequisites

- Microsoft 365 Business or Enterprise tenant
- Global Administrator or Application Administrator role in Entra ID
- Dedicated shared mailbox for CV intake (e.g. `recruitment@company.com`)
- OneDrive for Business (or SharePoint) storage for CV documents

---

## Step 1 — Register the Application in Entra ID

1. Sign in to [https://entra.microsoft.com](https://entra.microsoft.com) with your administrator account.
2. Navigate to **Identity → Applications → App registrations**.
3. Click **New registration**.
4. Fill in:
   - **Name**: `RecruitFlow`
   - **Supported account types**: *Accounts in this organizational directory only* (single tenant)
   - **Redirect URI**: Platform = **Web**, URI = `https://api.yourcompany.com/api/integrations/microsoft/callback`
     *(Replace with your actual production backend URL)*
5. Click **Register**.
6. Copy the **Application (client) ID** → this is `MICROSOFT_CLIENT_ID`.
7. Copy the **Directory (tenant) ID** → this is `MICROSOFT_TENANT_ID`.

---

## Step 2 — Create a Client Secret

1. In the app registration, go to **Certificates & secrets → Client secrets → New client secret**.
2. Set a meaningful description (e.g. `RecruitFlow Production 2024`) and an expiry (12 or 24 months).
3. Click **Add**.
4. **Copy the secret value immediately** — it is only shown once.
5. This is `MICROSOFT_CLIENT_SECRET`.

> [!CAUTION]
> Never commit the client secret to version control. Store it in a secrets manager or as an encrypted environment variable.

---

## Step 3 — Grant Required API Permissions

1. In the app registration, go to **API permissions → Add a permission → Microsoft Graph**.
2. Select **Delegated permissions** and add all of the following:

| Permission | Purpose |
|---|---|
| `Mail.Read` | Read emails and attachments in the signed-in recruitment mailbox |
| `Mail.Read.Shared` | Read emails and attachments in a delegated Exchange shared mailbox (least-privilege read-only; `Mail.ReadWrite` is NOT required) |
| `Files.ReadWrite` | Upload CV documents to OneDrive and sync candidate rows to the Excel workbook |
| `offline_access` | Refresh tokens without re-authenticating |
| `User.Read` | Verify the authenticated account identity |
| `openid`, `profile` | Standard OpenID Connect sign-in |

3. Click **Grant admin consent for [your tenant]** and confirm.

> [!IMPORTANT]
> **Least-Privilege Graph Permission Matrix** (based on actual Graph endpoints in `outlookSync.ts`, `emailService.ts`, `attachmentService.ts`, `excel.ts`, `excelDeletionService.ts`, `excelToDbSync.ts`):
>
> | Endpoint Pattern | Purpose | Required Delegated Scope |
> |---|---|---|
> | `/v1.0/me/mailFolders/{folder}/messages`, `/v1.0/me/messages/{id}` | Dedicated licensed mailbox polling & attachments (read-only) | `Mail.Read` |
> | `/v1.0/users/{MICROSOFT_MAILBOX_USER}/mailFolders/...`, `/messages/...` | Shared mailbox polling & attachments when `MICROSOFT_MAILBOX_USER` is set (read-only) | `Mail.Read.Shared` (+ Exchange Full Access) |
> | `/v1.0/me/drive/root:/Candidate_Resumes/...`, `/v1.0/me/drive/items/{id}/workbook/...` | OneDrive CV upload & Excel workbook/table/session sync | `Files.ReadWrite` |
> | OAuth token refresh & identity | Refresh tokens & verify signed-in user | `offline_access`, `User.Read`, `openid`, `profile` |
>
> **Not requested (not used)**: `Mail.ReadWrite`, `Mail.ReadWrite.Shared`, `Sites.Read.All`, `Sites.ReadWrite.All` (all OneDrive/Excel calls use `/me/drive/...`, not `/sites/...`).
>
> **Mailbox Modes**:
> - **Mode A (Dedicated licensed mailbox)**: Leave `MICROSOFT_MAILBOX_USER` unset and sign in via OAuth as the recruitment mailbox account (`/me/...`).
> - **Mode B (Shared mailbox via service account)**: Set `MICROSOFT_MAILBOX_USER=recruitment@company.com`, grant the service account **Full Access** to the shared mailbox in Exchange Online, and sign in via OAuth as the service account (`/users/{MICROSOFT_MAILBOX_USER}/...`).

---

## Step 4 — Configure the Redirect URI

1. In the app registration, go to **Authentication**.
2. Under **Web → Redirect URIs**, verify that your production redirect URI is listed:
   `https://api.yourcompany.com/api/integrations/microsoft/callback`
3. Under **Advanced settings**, enable **Allow public client flows**: **No**.
4. Under **Implicit grant**, leave all checkboxes **unchecked** (this app uses Authorization Code flow).

---

## Step 5 — Set Up the Recruitment Mailbox

RecruitFlow monitors a single mailbox for inbound CVs. Use a **shared mailbox** (not a personal account) for production.

1. In the Microsoft 365 admin centre, create a shared mailbox:
   - Display name: `Recruitment`
   - Email: `recruitment@company.com`
2. Grant the RecruitFlow service account (or the user who performs the initial OAuth login) **Full Access** to the shared mailbox.
3. During the RecruitFlow OAuth setup (via the admin dashboard), sign in as the user who has access to this shared mailbox.
4. Set `MAILBOX_FOLDER` in your `.env.production` to the folder name (default: `Inbox`).

> [!TIP]
> Create a dedicated sub-folder (e.g. `CVInbox`) and configure email rules to move CV emails there. This reduces noise from non-CV emails and prevents accidental processing.

---

## Step 6 — Set Up OneDrive Storage for CVs

CV attachments are stored in a OneDrive/SharePoint drive item.

1. The user who performs the OAuth flow must have read/write access to the drive.
2. After the initial OAuth login, use the admin dashboard to configure the target OneDrive folder path.
3. The drive item ID is stored in the database (`ExcelWorkbook.driveItemId`).

---

## Step 7 — Set Environment Variables

Add all values gathered in the steps above to `backend/.env.production`:

```env
MICROSOFT_CLIENT_ID=<Application (client) ID from Step 1>
MICROSOFT_CLIENT_SECRET=<Client secret value from Step 2>
MICROSOFT_TENANT_ID=<Directory (tenant) ID from Step 1>
MICROSOFT_REDIRECT_URI=https://api.yourcompany.com/api/integrations/microsoft/callback
TOKEN_ENCRYPTION_KEY=<32-byte AES key, base64-encoded — see ENVIRONMENT_VARIABLES.md>
```

---

## Step 8 — Perform the Initial OAuth Authorization

1. Deploy the application and open the admin dashboard.
2. Navigate to **Settings → Integrations → Microsoft 365**.
3. Click **Connect Microsoft 365**.
4. Sign in as the user who has access to the shared recruitment mailbox.
5. Grant all requested permissions.
6. The dashboard should show **Connected** with the mailbox email address.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `AADSTS50011` redirect_uri mismatch | Redirect URI in Entra does not match `MICROSOFT_REDIRECT_URI` env var | Update the redirect URI in the Entra app registration |
| `403 Insufficient privileges` on mail API | Admin consent not granted | Grant admin consent in Entra → API permissions |
| Token refresh fails after 90 days | `offline_access` permission not granted | Add `offline_access` to delegated permissions and re-authorize |
| `invalid_client` error | Wrong client ID or secret | Verify `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` |
| Integration endpoints return 503 | `INTEGRATION_API_KEY` not set in production | Set `INTEGRATION_API_KEY` in `backend/.env.production` |
