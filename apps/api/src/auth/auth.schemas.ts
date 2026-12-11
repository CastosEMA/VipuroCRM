import { z } from 'zod';

const password = z.string().min(10, 'Password must be at least 10 characters').max(200);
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

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
