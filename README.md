# InvoiceGuard

**AI-powered pre-payment invoice auditing platform for Indian MSMEs.**

Indian MSMEs lose working capital to silent supplier unit-price hikes, GST/arithmetic billing errors, invalid GSTINs (leading to Input Tax Credit disallowance), and accidental duplicate invoice payments. **InvoiceGuard** combines multimodal AI extraction (`gemini-2.5-flash`) with a 100% deterministic financial audit engine so finance teams can inspect every bill *before* releasing payment.

---

## Architecture

```text
+-------------------------------------------------------------------+
|                  Next.js Frontend (Vercel)                        |
|  - Dashboard (/)           - Split-Screen Audit (/audit)          |
|  - Price Analytics (/analytics)  - Invoice Ledger (/invoices)     |
+---------------------------------+---------------------------------+
                                  | HTTPS / REST (NEXT_PUBLIC_API_URL)
                                  v
+-------------------------------------------------------------------+
|                    FastAPI Backend (Render)                       |
|                                                                   |
|  POST /api/audit/upload ---> extractor.py (Gemini 2.5 Flash)      |
|                                    | Structured JSON              |
|                                    v                              |
|  POST /api/audit/sample/{id} -> audit_engine.py (Zero-AI Checks)  |
|                                   1. GSTIN Regex + Mod-36         |
|                                   2. Line-Item & GST Math (±₹1)   |
|                                   3. Duplicate Bill Detector      |
|                                   4. Silent Price-Hike (>5%)      |
|                                    |                              |
|                                    v                              |
|  GET /api/dashboard/stats, /api/invoices, /api/analytics/...,     |
|  GET /api/export/csv (Tally/CA Ready) <---> SQLite (invoiceguard.db)
+-------------------------------------------------------------------+
```

---

## Local Setup

### 1. Backend (`/backend`)

```bash
cd backend
python -m venv .venv

# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
# macOS / Linux
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY (optional if using built-in Demo Samples)

python seed.py
uvicorn main:app --reload
```

The API will run at `http://localhost:8000` with interactive Swagger docs at `http://localhost:8000/docs`.

### 2. Frontend (`/frontend`)

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000` in your browser.

---

## Deployment

### Backend on Render (Web Service)
1. Connect this repository in Render (or import `backend/render.yaml`).
2. Configure the Web Service:
   - **Root Directory**: `backend`
   - **Runtime**: Python (`PYTHON_VERSION=3.11.11`)
   - **Build Command**: `pip install -r requirements.txt`
   - **Start Command**: `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path**: `/health`
3. Set Environment Variables:
   - `GEMINI_API_KEY`: Your Google Gemini API key
   - `ALLOWED_ORIGINS`: `*` (or comma-separated Vercel URLs, e.g. `https://invoiceguard.vercel.app`)

### Frontend on Vercel
1. Import this repository in Vercel with **Root Directory** set to `frontend`.
2. Add Environment Variable:
   - `NEXT_PUBLIC_API_URL`: Your deployed Render API URL (e.g. `https://invoiceguard-api.onrender.com`)
3. Deploy — `npm run build` produces an optimized Next.js App Router build.
