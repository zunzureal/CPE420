import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
const currentDir = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(currentDir, '..');
const rootDir = resolve(backendDir, '..');
const envCandidates = [
    resolve(backendDir, '.env.local'),
    resolve(backendDir, '.env'),
    resolve(rootDir, '.env.local'),
    resolve(rootDir, '.env'),
];
for (const envPath of envCandidates) {
    if (existsSync(envPath)) {
        dotenv.config({ path: envPath, override: false });
    }
}
export const config = {
    port: Number(process.env.PORT ?? 4000),
    supabaseUrl: process.env.SUPABASE_URL ?? '',
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    typhoonApiKey: process.env.TYPHOON_API_KEY ?? '',
    typhoonBaseUrl: process.env.TYPHOON_BASE_URL ?? 'https://api.opentyphoon.ai/v1',
    typhoonModel: process.env.TYPHOON_MODEL ?? 'typhoon-v2.5-30b-a3b-instruct',
    frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-key-change-in-production',
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    emailFrom: process.env.EMAIL_FROM ?? 'onboarding@resend.dev',
};
export function assertConfig() {
    if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
        throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
    }
}
