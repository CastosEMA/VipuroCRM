import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { ZodPipe } from '../common/zod.js';
import { AuthService, type ClientMeta, type IssuedTokens } from './auth.service.js';
import { PasswordResetService } from './password-reset.service.js';
import type { AuthContext } from './auth.types.js';
import { Auth, NoImpersonation, PlatformAdminOnly, Public } from './decorators.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  impersonateSchema,
  loginSchema,
  preferencesSchema,
  type Preferences,
  registerSchema,
  resetPasswordSchema,
  switchOrgSchema,
  type LoginInput,
  type RegisterInput,
} from './auth.schemas.js';

export const REFRESH_COOKIE = 'vipuro_rt';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly resets: PasswordResetService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(@Body(new ZodPipe(registerSchema)) body: RegisterInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.register(body, meta(req)));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(@Body(new ZodPipe(loginSchema)) body: LoginInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.login(body, meta(req)));
  }

  @Public()
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw new UnauthorizedException('No refresh token');
    try {
      return this.respond(res, await this.auth.refresh(token, meta(req)));
    } catch (err) {
      this.clearCookie(res);
      throw err;
    }
  }

  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (token) await this.auth.logout(token);
    this.clearCookie(res);
  }

  @NoImpersonation()
  @HttpCode(204)
  @Post('logout-all')
  async logoutAll(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutAll(auth.userId);
    this.clearCookie(res);
  }

  @HttpCode(200)
  @Post('switch-organization')
  async switchOrganization(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(switchOrgSchema)) body: { organizationId: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.switchOrganization(auth, body.organizationId, req.cookies?.[REFRESH_COOKIE], meta(req));
    return this.respond(res, tokens);
  }

  @PlatformAdminOnly()
  @HttpCode(200)
  @Post('impersonate')
  async impersonate(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(impersonateSchema)) body: { userId: string; organizationId?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(res, await this.auth.impersonate(auth.userId, body, req.cookies?.[REFRESH_COOKIE], meta(req)));
  }

  @HttpCode(200)
  @Post('stop-impersonation')
  async stopImpersonation(@Auth() auth: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.stopImpersonation(auth, req.cookies?.[REFRESH_COOKIE], meta(req)));
  }

  @NoImpersonation()
  @HttpCode(204)
  @Post('change-password')
  async changePassword(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(changePasswordSchema)) body: { currentPassword: string; newPassword: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.changePassword(auth.userId, body.currentPassword, body.newPassword);
    this.clearCookie(res);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  @Post('forgot-password')
  forgotPassword(@Body(new ZodPipe(forgotPasswordSchema)) body: { email: string }) {
    this.resets.request(body.email);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('reset-password')
  async resetPassword(@Body(new ZodPipe(resetPasswordSchema)) body: { token: string; newPassword: string }, @Res({ passthrough: true }) res: Response) {
    await this.resets.reset(body.token, body.newPassword);
    this.clearCookie(res);
  }

  @Get('me')
  me(@Auth() auth: AuthContext) {
    return this.auth.me(auth);
  }

  @NoImpersonation()
  @Patch('me')
  setPreferences(@Auth() auth: AuthContext, @Body(new ZodPipe(preferencesSchema)) body: Preferences) {
    return this.auth.setPreferences(auth, body);
  }

  private respond(res: Response, tokens: IssuedTokens) {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/auth',
      expires: tokens.refreshExpiresAt,
    });
    return { accessToken: tokens.accessToken, expiresIn: tokens.accessTokenExpiresIn };
  }

  private clearCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  }
}

function meta(req: Request): ClientMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}
