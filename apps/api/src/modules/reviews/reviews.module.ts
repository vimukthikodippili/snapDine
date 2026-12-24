import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import {
  AdminReviewsController,
  CustomerReviewsController,
} from './reviews.controller';
import { ReviewsService } from './reviews.service';

// Guest reviews and dish ratings (Module 6). Moderation tools come later.
@Module({
  imports: [StorageModule],
  controllers: [CustomerReviewsController, AdminReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
