import express from 'express';
import {
  buildAppleAppSiteAssociationPayload,
  buildAssetLinksPayload,
} from '../../domain/sharePreview.js';

const router = express.Router();

router.get('/assetlinks.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  return res.status(200).type('application/json').send(JSON.stringify(buildAssetLinksPayload()));
});

router.get('/apple-app-site-association', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  return res
    .status(200)
    .type('application/json')
    .send(JSON.stringify(buildAppleAppSiteAssociationPayload()));
});

export default router;
