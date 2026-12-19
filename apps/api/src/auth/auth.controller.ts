import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { type LoginRequest, loginRequestSchema, type SessionUser } from '@obmen/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../http/api-error.js';
import { ZodBody } from '../http/zod-validation.pipe.js';
import { CurrentUser, ForAnyRole, Public } from './access.js';
import { clearSessionCookie, readSessionToken, setSessionCookie } from './session-cookie.js';
import { SessionsService } from './sessions.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly sessions: SessionsService) {}

  /** Вход: новая сессия и cookie. Прежняя сессия этого браузера удаляется. */
  @Post('login')
  @Public()
  @HttpCode(200)
  async login(
    @ZodBody(loginRequestSchema) body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionUser> {
    const user = await this.sessions.verifyCredentials(body.login, body.password);
    if (user === undefined) {
      throw new ApiError(401, 'invalid_credentials', 'Неверный логин или пароль');
    }
    await this.sessions.close(readSessionToken(request));
    setSessionCookie(request, response, await this.sessions.open(user.id));
    return user;
  }

  /** Выход удаляет сессию. Без сессии тоже отвечает `204`: выйти можно и после истечения. */
  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.sessions.close(readSessionToken(request));
    clearSessionCookie(request, response);
  }

  @Get('me')
  @ForAnyRole()
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }
}
