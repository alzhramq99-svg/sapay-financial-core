import { Module } from '@nestjs/common';
import { MailerService } from '../mail/mailer.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
@Module({controllers:[AuthController],providers:[AuthService,AuthGuard,PasswordResetService,MailerService],exports:[AuthGuard,AuthService]})
export class AuthModule {}
