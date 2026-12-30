import { Injectable } from '@nestjs/common';
import { RemindersRepository } from './reminders.repository.js';

@Injectable()
export class RemindersService {
  constructor(private readonly repository: RemindersRepository) {}
  async list(userId: string) {
    const workspaceId = await this.repository.workspace(userId);
    return {
      items: workspaceId ? await this.repository.list(workspaceId) : [],
    };
  }
}
