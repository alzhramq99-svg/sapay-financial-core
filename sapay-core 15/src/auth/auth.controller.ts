import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
type AuthRequest = Request & { user: { userId: string; sessionId?: string } };
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly passwordReset: PasswordResetService) {}
  @Post('register') register(@Body() body: {email:string;password:string}) { return this.auth.register(body); }
  @Post('login') login(@Body() body: {email:string;password:string}) { return this.auth.login(body); }
  @Post('refresh') @HttpCode(200) refresh(@Body() body: {refreshToken:string}) { return this.auth.refresh(body); }
  @UseGuards(AuthGuard) @Post('logout') @HttpCode(200)
  logout(@Req() req: AuthRequest) { return this.auth.logout(req.user.userId, req.user.sessionId); }
  /** Always 202 with the same body, whether or not the email is registered. */
  @Post('password-reset/request') @HttpCode(202)
  requestPasswordReset(@Body() body: {email:string}) { return this.passwordReset.request(body); }
  @Post('password-reset/confirm') @HttpCode(200)
  confirmPasswordReset(@Body() body: {token:string;password:string}) { return this.passwordReset.confirm(body); }
}
