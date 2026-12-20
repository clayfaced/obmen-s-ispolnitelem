import { type DynamicModule, Module } from '@nestjs/common';
import type { Profile } from '../settings/settings.js';
import { AuthController } from './auth.controller.js';
import { DemoAccountsController } from './demo-accounts.controller.js';
import { SessionsService } from './sessions.service.js';

/** Вход, сессии и роли. Guard доступа подключается глобально в `ApiModule`. */
@Module({})
export class AuthModule {
  static forRoot(profile: Profile): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController, ...(profile === 'demo' ? [DemoAccountsController] : [])],
      providers: [SessionsService],
      exports: [SessionsService],
    };
  }
}
