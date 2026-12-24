import { Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthUserProfile, ErrorCode, UserRole } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';

export const BCRYPT_COST_FACTOR = 12;

type Db = PrismaService | Prisma.TransactionClient;

export function toUserProfile(user: User): AuthUserProfile {
  return {
    id: user.id,
    email: user.email,
    role: user.role as unknown as UserRole,
    restaurantId: user.restaurantId,
    isOwner: user.isOwner,
    firstName: user.firstName,
    lastName: user.lastName,
  };
}

// User persistence shared by registration, login and staff invites. Team
// management rules (who may add/remove whom) live in StaffService.
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, BCRYPT_COST_FACTOR);
  }

  // Creates a user row, translating a duplicate email into a specific error.
  // The email pre-check gives the friendly error in the common case; the
  // catch covers two concurrent signups racing for the same address.
  // Accepts a transaction client so registration (restaurant + owner) and
  // invite acceptance (claim invite + user) stay atomic.
  async createUser(
    data: Prisma.UserUncheckedCreateInput,
    db: Db = this.prisma,
  ): Promise<User> {
    const existing = await db.user.findUnique({ where: { email: data.email } });
    if (existing) throw this.emailInUse();

    try {
      return await db.user.create({ data });
    } catch (error) {
      if (isUniqueViolation(error, 'email')) throw this.emailInUse();
      throw error;
    }
  }

  private emailInUse() {
    return AppException.conflict(
      ErrorCode.EMAIL_ALREADY_IN_USE,
      'An account with this email already exists.',
      [{ field: 'email', message: 'Already in use' }],
    );
  }
}
