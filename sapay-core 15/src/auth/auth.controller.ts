import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly passwordReset: PasswordResetService) {}
  @Post('register') register(@Body() body: {email:string;password:string}) { return this.auth.register(body); }
  @Post('login') login(@Body() body: {email:string;password:string}) { return this.auth.login(body); }
  @Post('refresh') @HttpCode(200) refresh(@Body() body: {refreshToken:string}) { return this.auth.refresh(body); }
  @Post('logout') @HttpCode(200)
  logout(@Headers('authorization') authHeader: string | undefined, @Body() body?: {refreshToken?:string}) {
    let claims: { userId: string; sessionId?: string } | undefined;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      try { claims = this.auth.verifyToken(authHeader.slice(7)); } catch { /* fall back to refreshToken */ }
    }
    return this.auth.logout({ userId: claims?.userId, sessionId: claims?.sessionId, refreshToken: body?.refreshToken });
  }
  /** Always 202 with the same body, whether or not the email is registered. */
  @Post('password-reset/request') @HttpCode(202)
  requestPasswordReset(@Body() body: {email:string}) { return this.passwordReset.request(body); }
  @Post('password-reset/confirm') @HttpCode(200)
  confirmPasswordReset(@Body() body: {token:string;password:string}) { return this.passwordReset.confirm(body); }
}
