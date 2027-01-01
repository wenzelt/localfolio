import postgres from 'postgres'
import { buyDeps } from '../../../src/buy-deps'
import { createDerivativeBuyRoute, listDerivativesRoute, updateDerivativeRoute } from '../../../src/derivative-routes'

export const dynamic = 'force-dynamic'
const sql = postgres(process.env.DATABASE_URL ?? '')

export const GET = (request: Request) => listDerivativesRoute(request, { ...buyDeps(), sql })
export const POST = (request: Request) => createDerivativeBuyRoute(request, { ...buyDeps(), sql })
export const PATCH = (request: Request) => updateDerivativeRoute(request, { ...buyDeps(), sql })