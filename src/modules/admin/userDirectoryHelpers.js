import { escapeRegex, sanitizeCsvCell } from './analyticsHelpers.js';

export function buildAdminUsersFilter(query = {}) {
  const status = String(query.status || 'all').trim().toLowerCase();
  const filter = { isDeleted: status === 'deleted' ? true : { $ne: true } };

  const role = String(query.role || 'all').trim().toLowerCase();
  if (role && role !== 'all' && ['user', 'artist', 'admin'].includes(role)) {
    filter.role = role;
  }

  if (status === 'banned') {
    filter.isBan = true;
  } else if (status === 'deactivated') {
    filter.isBan = { $ne: true };
    filter.isDeactivated = true;
  } else if (status === 'active') {
    filter.isBan = { $ne: true };
    filter.isDeactivated = { $ne: true };
  }

  const verified = String(query.verified || 'all').trim().toLowerCase();
  if (verified === 'verified') {
    filter.isEmailVerified = true;
  } else if (verified === 'unverified') {
    filter.isEmailVerified = { $ne: true };
  }

  const search = String(query.search || '').trim();
  if (search) {
    const safeRe = new RegExp(escapeRegex(search.slice(0, 120)), 'i');
    filter.$or = [
      { username: safeRe },
      { email: safeRe },
      { firstName: safeRe },
      { lastName: safeRe },
      { phoneNumber: safeRe },
    ];
    if (status === 'deleted') {
      filter.$or.push({ deletedOriginalEmail: safeRe }, { deletedOriginalUsername: safeRe });
    }
  }

  return filter;
}

export function resolveUsersSort(sortKey = 'newest') {
  const clean = String(sortKey || 'newest').trim().toLowerCase();
  if (clean === 'oldest') return { createdAt: 1, _id: 1 };
  if (clean === 'name') return { username: 1, email: 1, _id: 1 };
  if (clean === 'deleted') return { deletedAt: -1, _id: -1 };
  return { createdAt: -1, _id: -1 };
}

export function formatUsersDirectoryCsv(rows = []) {
  const headers = [
    'User ID',
    'Username',
    'Full Name',
    'Email',
    'Phone',
    'Role',
    'Email Verified',
    'Status',
    'Membership',
    'Orders',
    'Total Spent ($)',
    'Joined At',
  ];

  const csvRows = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
    const phone = [row.countryCode, row.phoneNumber].filter(Boolean).join(' ').trim();
    const status = row.isDeleted
      ? row.isPiiPurged
        ? 'Deleted (Purged)'
        : 'Deleted'
      : row.isBan
        ? 'Banned'
        : row.isDeactivated
          ? 'Deactivated'
          : 'Active';
    csvRows.push(
      [
        String(row._id || ''),
        row.deletedOriginalUsername || row.username || '',
        fullName,
        row.deletedOriginalEmail || row.email || '',
        phone,
        row.role || 'user',
        row.isEmailVerified ? 'Yes' : 'No',
        status,
        row.subscription?.planName || 'None',
        Number(row.orderCount ?? 0),
        Number(row.totalSpent ?? 0).toFixed(2),
        row.createdAt ? new Date(row.createdAt).toISOString() : '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  return csvRows.join('\n');
}
