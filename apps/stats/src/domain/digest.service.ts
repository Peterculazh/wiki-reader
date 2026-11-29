import { Injectable } from '@nestjs/common';
import { DigestCreate, DigestRepository } from './digest.repository.js';

@Injectable()
export class DigestService {
  constructor(private readonly digestRepo: DigestRepository) {}

  save(digest: DigestCreate) {
    return this.digestRepo.save(digest);
  }

  getLatest() {
    return this.digestRepo.findLatest();
  }
}
