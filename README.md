# Integration Gateway - Submission

This is my implementation for the Integration Gateway boundary and processing pipeline case study. It handles partner submissions (JSON metadata + binary attachments), processes them asynchronously, encrypts files at rest, generates secure PDF reports, and handles resilient webhook delivery.

---

## Tech Stack
- **Backend**: NestJS, PostgreSQL, Prisma ORM, BullMQ (Redis-based queue), PDFKit.
- **Frontend**: React, TypeScript, Vite, CSS.
- **Infrastructure**: Docker Compose (for local PostgreSQL and Redis).

---

## Quick Start Guide

### 1. Databases (Docker)
Ensure Docker is running and spin up PostgreSQL and Redis in the background:
```bash
docker compose up -d
```

### 2. Backend Setup
1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Copy the example env file:
   ```bash
   copy .env.example .env
   ```
3. Install dependencies and run migrations:
   ```bash
   npm install
   npx prisma migrate dev
   ```
4. Start the NestJS dev server:
   ```bash
   npm run start:dev
   ```
The API will run on `http://localhost:3000/v1`.

### 3. Frontend Setup (Developer Console)
1. In a new terminal, navigate to the frontend directory:
   ```bash
   cd frontend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the Vite dev server:
   ```bash
   npm run dev
   ```
Open `http://localhost:5173` in your browser.

---

## Key Implementation Details & Architecture

### 1. Idempotency (X-Idempotency-Key)
To handle network retries gracefully and avoid double job creation, I used an API idempotency key pattern:
- The partner sends a unique key in the `X-Idempotency-Key` header.
- The backend checks for a match in the `IdempotencyRecord` table. If it exists, the cached response is returned immediately.
- If it's a new submission, the job and idempotency record are created inside a database transaction block. The unique constraint `@@unique([partnerId, idempotencyKey])` acts as a guard against concurrent race conditions.

### 2. Off-Thread Async Processing (Queue/Worker)
- I selected **BullMQ** with **Redis** to run the processing pipeline off the web request thread.
- **Why?** It ensures process crash resilience (jobs are persisted in Redis), supports horizontal worker scaling, and has built-in retry delays.
- On job ingestion, the API responds with `202 Accepted` and queues the job. The worker simulates processing, generates a PDF, encrypts it, and triggers the webhook pipeline.

### 3. Encryption at Rest & Secure Downloads
- **Encryption**: Attachments and reports are encrypted at rest using **AES-256-GCM**. The random IV and authentication tag are stored in the database.
- **Secure Downloads**: Files cannot be accessed publicly. Instead, `GET /v1/download/:jobId` validates a short-lived HMAC-signed JWT-like token (15-minute TTL) before decrypting the file on-the-fly and streaming it to the partner. Timing-safe comparison is used to verify the token signature.

### 4. Resilient Webhooks & Timing-Safe Signing
- **Delivery**: BullMQ retries failed webhook deliveries up to 5 times using exponential backoff (immediate, 30s, 2m, 10m, 1h). If all fail, the delivery is marked as `dead_letter`.
- **Signing**: Webhook payloads are hashed with HMAC-SHA256 using the partner's secret key and sent in the `X-Webhook-Signature` header. The partner uses their secret key to verify the payload timing-safely.
- **Deduplication**: Webhooks are delivered at-least-once. The partner should check the `jobId` in the payload on their end to avoid double-processing.

---

## If I Had More Time...
- **S3 / Cloud Storage**: Swap disk storage for AWS S3 with KMS envelope encryption and secure presigned URLs.
- **Distributed Locks**: Use Redis Redlock for locking idempotency keys during simultaneous concurrent requests.
- **Rate Limiting**: Add API throttling per partner API key (e.g., token bucket pattern).
- **APIs and Swagger Docs**: Integrate NestJS Swagger (`@nestjs/swagger`) to auto-generate openAPI endpoints documentation.
