// Usage:
//   $env:ADMIN_EMAIL="admin@company.com"; $env:ADMIN_NAME="Admin"; $env:ADMIN_PASSWORD="..."; npm run admin:create
// Never commit default credentials into source control.
import 'dotenv/config';
import { prisma } from '../lib/db';
import { hashPassword } from '../lib/authService';

async function main() {
  const email = (process.env.ADMIN_EMAIL || process.argv[2] || '').toLowerCase().trim();
  const name = (process.env.ADMIN_NAME || process.argv[3] || 'RecruitFlow Admin').trim();
  const password = process.env.ADMIN_PASSWORD || process.argv[4] || '';

  if (!email || !password || password.length < 8) {
    console.error('Usage: set ADMIN_EMAIL, ADMIN_NAME (optional), and ADMIN_PASSWORD (min 8 chars).');
    process.exit(1);
  }

  const passwordHash = hashPassword(password);
  const user = await prisma.user.upsert({
    where: { email },
    create: { email, name, passwordHash, role: 'admin', isActive: true },
    update: { name, passwordHash, role: 'admin', isActive: true },
    select: { id: true, email: true, name: true, role: true },
  });

  console.log('Admin account ready:', JSON.stringify(user));
}

main()
  .catch((err) => {
    console.error('Failed to create admin:', err.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
