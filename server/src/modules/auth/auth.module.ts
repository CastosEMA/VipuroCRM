/*external modules*/
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
/*modules*/
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
/*schemas*/
import { User, UserSchema } from '@schemas/user';
/*services*/
import { AuthService } from './auth.service';
/*strategies*/
import { JwtStrategy } from './strategies/jwt.strategy';
/*controllers*/
import { AuthController } from './auth.controller';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService) => {
        const secret = configService.get('jwtToken.secret');
        const expiresIn = configService.get('jwtToken.expireMinutes');
        return {
          secret,
          signOptions: { expiresIn: `${expiresIn}m` },
        };
      },
      inject: [ConfigService],
    }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy],
  exports: [AuthService, JwtStrategy],
})
export class AuthModule {}

