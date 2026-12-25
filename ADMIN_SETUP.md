# راهنمای مدیر سایت (تنظیم یک‌باره ورود خودکار با گوگل)

کاربران نهایی هیچ نیازی به تنظیم دستی ندارند؛ کافی است شما به‌عنوان مدیر سایت فقط **یک‌بار** شناسه Google OAuth را در `.env` (یا GitHub Secrets برای GitHub Pages) قرار دهید تا دکمه **«ادامه با حساب گوگل»** برای تمام بازدیدکنندگان سایت به‌صورت یک‌کلیکه و خودکار کار کند.

## مراحل (حدود ۳ دقیقه)

1. در [Google Cloud Console](https://console.cloud.google.com/) یک پروژه جدید بسازید و **Google Drive API** را Enable کنید.
2. در **Google Auth Platform / OAuth consent screen**:
   - نوع را **External** انتخاب کنید.
   - نام سایت (`ذهن دوم`) و ایمیل پشتیبانی را وارد کنید.
   - اسکوپ `https://www.googleapis.com/auth/drive.appdata` را اضافه کنید.
   - روی **Publish App** بزنید تا همه کاربران بتوانند وارد شوند (یا در حالت Testing ایمیل‌های تست را اضافه کنید).
3. در **Credentials → Create Credentials → OAuth client ID → Web application**:
   - در **Authorized JavaScript origins** دامنه‌های خود را اضافه کنید:
     - `http://localhost:3000`
     - `https://arminabdijs.github.io` (یا دامنه اصلی شما)
4. یک فایل `.env` در ریشه پروژه بسازید (بر اساس `.env.example`):
   ```env
   VITE_GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
   ```
   و برای دیپلوی خودکار در GitHub Actions، همین مقدار را در **Repository Settings → Secrets and variables → Actions** با نام `VITE_GOOGLE_CLIENT_ID` ثبت کنید.
