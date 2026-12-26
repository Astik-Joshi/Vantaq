import { Express } from 'express'
import swaggerJsdoc from 'swagger-jsdoc'
import swaggerUi from 'swagger-ui-express'

// OpenAPI 3.x specification options
const options = {
  definition: {
    openapi: '3.1.0',
    info: {
      title: 'Vantaq API',
      description: 'Vantaq is a project management platform API. Use this API to manage projects, tasks, and team collaboration.',
      version: '1.0.0',
      contact: {
        name: 'Vantaq Support',
        email: 'support@vantaq.com'
      }
    },
    servers: [
      {
        url: process.env.NODE_ENV === 'production'
          ? 'https://api.vantaq.com/v1'
          : 'http://localhost:3000/api/v1',
        description: process.env.NODE_ENV === 'production' ? 'Production server' : 'Development server'
      }
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter **Bearer** followed by a space and then your token.'
        }
      },
      schemas: {
        User: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', description: 'User ID' },
            name: { type: 'string', description: 'User name' },
            email: { type: 'string', format: 'email', description: 'User email' },
            createdAt: { type: 'string', format: 'date-time', description: 'Account creation date' }
          }
        },
        Project: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', description: 'Project ID' },
            name: { type: 'string', description: 'Project name' },
            description: { type: 'string', description: 'Project description' },
            slug: { type: 'string', description: 'URL-friendly project slug' },
            createdAt: { type: 'string', format: 'date-time', description: 'Project creation date' },
            ownerId: { type: 'string', format: 'uuid', description: 'Owner user ID' }
          }
        },
        Error: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: { type: 'string', description: 'Error message' }
          }
        },
        Pagination: {
          type: 'object',
          properties: {
            total: { type: 'integer', description: 'Total number of items' },
            page: { type: 'integer', description: 'Current page number' },
            limit: { type: 'integer', description: 'Items per page' },
            totalPages: { type: 'integer', description: 'Total number of pages' }
          }
        },
        AuthTokens: {
          type: 'object',
          properties: {
            accessToken: { type: 'string', description: 'JWT access token' },
            refreshToken: { type: 'string', description: 'JWT refresh token' }
          }
        }
      }
    },
    security: [{ bearerAuth: [] }]
  },
  apis: [
    './src/routes/*.ts',
    './src/controllers/*.ts',
    './src/middleware/*.ts'
  ]
}

// Generate swagger specifications
export const swaggerSpec = swaggerJsdoc(options)

// Setup swagger UI route
export function setupSwagger(app: Express): void {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
    customCss: `
      .swagger-ui .topbar { display: none }
      .swagger-ui .info .title { color: #2563eb }
    `,
    customSiteTitle: 'Vantaq API Documentation',
    swaggerOptions: {
      docExpansion: 'none',
      filter: true,
      showRequestDuration: true,
      defaultModelsExpandDepth: -1,
    }
  }))
}