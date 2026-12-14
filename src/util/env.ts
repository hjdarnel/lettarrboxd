import { z } from 'zod';

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  LETTERBOXD_URL: z.string().url(),
  RADARR_MINIMUM_AVAILABILITY: z.string().default('released'),
  RADARR_ROOT_FOLDER_ID: z.string().regex(/^\d+$/, 'Must be the numeric root folder ID from Radarr, not a path (see README)').optional(),
  RADARR_TAGS: z.string().optional(),
  RADARR_ADD_UNMONITORED: z.string().default('false').transform(val => val.toLowerCase() === 'true'),
  CHECK_INTERVAL_MINUTES: z.string().default('10').transform(Number).pipe(z.number().min(10)),
  LETTERBOXD_TAKE_AMOUNT: z.string().optional().transform(val => val ? Number(val) : undefined).pipe(z.number().positive().optional()),
  LETTERBOXD_TAKE_STRATEGY: z.enum(['oldest', 'newest']).optional(),
  DRY_RUN: z.string().default('false').transform(val => val.toLowerCase() === 'true'),
  FLARESOLVERR_URL: z.string().url().optional(),
  FLARESOLVERR_MAX_TIMEOUT: z.string().default('60000').transform(Number).pipe(z.number().int().positive()),
  DATA_DIR: z.string().default('./data'),
  LIST_SERVER_PORT: z.string().default('3000').transform(Number).pipe(z.number().int().min(1).max(65535))
});

// push: lettarrboxd adds movies to Radarr itself (upstream behaviour).
// list: Radarr pulls the list from the HTTP endpoint, so no Radarr credentials are needed.
const envSchema = z.preprocess(
  input => ({ SYNC_MODE: 'push', ...(input as object) }),
  z.discriminatedUnion('SYNC_MODE', [
    baseSchema.extend({
      SYNC_MODE: z.literal('push'),
      RADARR_API_URL: z.string(),
      RADARR_API_KEY: z.string(),
      RADARR_QUALITY_PROFILE: z.string()
    }),
    baseSchema.extend({
      SYNC_MODE: z.literal('list'),
      RADARR_API_URL: z.string().optional(),
      RADARR_API_KEY: z.string().optional(),
      RADARR_QUALITY_PROFILE: z.string().optional()
    })
  ], { error: 'Must be "push" or "list"' })
).refine(data => {
  const hasTakeAmount = data.LETTERBOXD_TAKE_AMOUNT !== undefined;
  const hasTakeStrategy = data.LETTERBOXD_TAKE_STRATEGY !== undefined;
  
  // If one is specified, both must be specified
  if (hasTakeAmount && !hasTakeStrategy) {
    return false;
  }
  
  if (hasTakeStrategy && !hasTakeAmount) {
    return false;
  }
  
  return true;
}, {
  message: "When using movie limiting, both LETTERBOXD_TAKE_AMOUNT and LETTERBOXD_TAKE_STRATEGY must be specified",
  path: ["LETTERBOXD_TAKE_AMOUNT", "LETTERBOXD_TAKE_STRATEGY"]
});

export type Env = z.infer<typeof envSchema>;

function validateEnv(): Env {
  const result = envSchema.safeParse(process.env);
  
  if (!result.success) {
    console.error('Environment validation failed:');
    result.error.issues.forEach(error => {
      console.error(`- ${error.path.join('.')}: ${error.message}`);
    });
    process.exit(1);
  }
  
  return result.data;
}

const env = validateEnv();
export default env;
