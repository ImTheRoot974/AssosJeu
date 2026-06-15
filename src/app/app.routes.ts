import { Routes } from '@angular/router';
import { LoginComponent } from './auth/login/login.component';
import { ActionComponent } from './auth/action/action.component';
import { AuthGuard } from './auth/auth.guard';
import { adminGuard } from './auth/admin.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  { path: 'auth/action', component: ActionComponent },
  {
    path: 'profile',
    loadComponent: () =>
      import('./features/profile/profile.component').then((m) => m.ProfileComponent),
    canActivate: [AuthGuard],
  },
  {
    path: 'admin/users',
    loadComponent: () =>
      import('./features/admin/users/users-admin.component').then((m) => m.UsersAdminComponent),
    canActivate: [AuthGuard, adminGuard],
  },
  {
    path: '',
    loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
    canActivate: [AuthGuard],
  },
  { path: '**', redirectTo: '' },
];
