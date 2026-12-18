import { Module } from '@nestjs/common';
import { RozetkaController } from './rozetka.controller';
import { RozetkaService } from './rozetka.service';

@Module({
  imports: [],
  controllers: [RozetkaController],
  providers: [RozetkaService],
  exports: [RozetkaService],
})
export class RozetkaModule {}
