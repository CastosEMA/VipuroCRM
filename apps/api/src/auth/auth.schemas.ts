import { z } from 'zod';

const password = z.string().min(10, 'Пароль має містити щонайменше 10 символів').max(200);
const email = z.email().max(254).transform((v) => v.trim().toLowerCase());

export const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(1).max(120),
  email,
  password,
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
  organizationId: z.uuid().optional(),
});

export const switchOrgSchema = z.object({ organizationId: z.uuid() });

export const impersonateSchema = z.object({ userId: z.uuid(), organizationId: z.uuid().optional() });

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), newPassword: password });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export const preferencesSchema = z.object({ splitChart: z.boolean().optional(), showReturns: z.boolean().optional() });
export type Preferences = z.infer<typeof preferencesSchema>;
