import { provideHttpClient } from '@angular/common/http';
import { importProvidersFrom, isDevMode, provideZoneChangeDetection } from '@angular/core';
import { provideFirebaseApp, initializeApp, getApp } from '@angular/fire/app';
import { provideAuth } from '@angular/fire/auth';
import { provideFirestore } from '@angular/fire/firestore';
import { provideFunctions } from '@angular/fire/functions';
import { provideDatabase, getDatabase } from '@angular/fire/database';
import { provideMessaging } from '@angular/fire/messaging';
import { getAuth } from '@angular/fire/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getFunctions } from '@angular/fire/functions';
import { getMessaging } from '@angular/fire/messaging';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideRouter, withEnabledBlockingInitialNavigation } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';

import { AppComponent } from './app/app.component';
import { routes } from './app/app.routes';
import { byFirebaseCode, byRegex } from './app/shared/errors/error-helpers';
import { ERROR_RULES } from './app/shared/errors/error-rules';
import { environment } from './environments/environment';

bootstrapApplication(AppComponent, {
  providers: [
    provideZoneChangeDetection(),
    provideRouter(routes, withEnabledBlockingInitialNavigation()),
    provideAnimations(),
    provideHttpClient(),

    provideFirebaseApp(() => initializeApp(environment.firebase)),
    provideAuth(() => getAuth()),
    importProvidersFrom(MatSnackBarModule),
    provideFirestore(() =>
      initializeFirestore(getApp(), {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      }),
    ),
    provideFunctions(() => getFunctions(undefined, 'europe-west1')),
    provideDatabase(() => getDatabase()),
    provideMessaging(() => getMessaging()),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    {
      provide: ERROR_RULES,
      multi: true,
      useValue: [
        byRegex(/d(?:e|\u00e9)j(?:a|\u00e0).*pr(?:e|\u00ea)t(?:e|\u00e9)/i, 'warning'),
        byFirebaseCode('permission-denied', 'error', 'Acces refuse.'),
        byFirebaseCode('unavailable', 'warning', 'Reseau instable, reessayez.'),
        byRegex(/quota|rate.*limit/i, 'warning'),
      ],
    },
  ],
}).catch((err) => console.error(err));
