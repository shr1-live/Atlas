import { ErrorHandler } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';

/** An error is thrown on, so that the browser check of Atlas sees it. Angular would only write it to the console. */
const show = (e: unknown) => void setTimeout(() => { throw e; });

bootstrapApplication(App, { providers: [{ provide: ErrorHandler, useValue: { handleError: show } }] }).catch(show);
