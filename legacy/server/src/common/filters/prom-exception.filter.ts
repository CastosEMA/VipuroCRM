import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { Request, Response } from 'express';
import { LibErrors } from '@lib/prom';

@Catch(LibErrors.PromAPIError, LibErrors.AxiosExtendedError)
export class PromExceptionFilter implements ExceptionFilter {
  catch(
    exception: LibErrors.PromAPIError<any> | LibErrors.AxiosExtendedError,
    host: ArgumentsHost,
  ) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof LibErrors.PromAPIError) {
      response.status(500).json({
        type: exception.type,
        message: exception.message,
        data: exception.data,

        path: exception.path,
        timestamp: exception.timestamp,
      });
    }

    if (exception instanceof LibErrors.AxiosExtendedError) {
      const { status: originalStatus, statusText } = exception.response;
      // Map 401 from third party to 400 so it doesn't trigger frontend logout
      const statusCode = originalStatus === 401 ? 400 : originalStatus;
      const message = originalStatus === 401 
        ? 'Необхідно налаштувати правильний токен доступу до Prom.ua в налаштуваннях компанії' 
        : exception.message;

      response.status(statusCode).json({
        statusCode,
        statusText,
        url: request.url,
        message,
        data: exception.data,
        path: exception.path,
        timestamp: exception.timestamp,
      });
    }
  }
}
