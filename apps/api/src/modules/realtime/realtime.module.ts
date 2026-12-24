import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EventsGateway } from './events.gateway';
import { EventsService } from './events.service';
import { WsAuthService } from './ws-auth.service';

@Module({
  imports: [JwtModule.register({})],
  providers: [EventsGateway, EventsService, WsAuthService],
  exports: [EventsService],
})
export class RealtimeModule {}
