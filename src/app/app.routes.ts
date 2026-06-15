import { Routes } from '@angular/router';
import { LoginComponent } from './auth/login/login.component';
import { GameListComponent } from './features/games/game-list/game-list.component';
import { GameDetailComponent } from './features/games/game-detail/game-detail.component';
import { AuthGuard } from './auth/auth.guard';
import { catalogAdminGuard } from './auth/catalog-admin.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  {
    path: 'profile',
    loadComponent: () =>
      import('./features/profile/profile.component').then((m) => m.ProfileComponent),
    canActivate: [AuthGuard],
  },
  {
    path: 'friends/:uid/games',
    loadComponent: () =>
      import('./features/friends/friend-games/friend-games.component').then(
        (m) => m.FriendGamesComponent,
      ),
    canActivate: [AuthGuard],
  },
  {
    path: 'friends/:uid/games/:id',
    component: GameDetailComponent,
    canActivate: [AuthGuard],
  },
  {
    path: 'admin/catalog',
    loadComponent: () =>
      import('./features/admin/catalog-admin/catalog-admin.component').then(
        (m) => m.CatalogAdminComponent,
      ),
    canActivate: [AuthGuard, catalogAdminGuard],
  },
  { path: '', component: GameListComponent, canActivate: [AuthGuard] },
  { path: 'games/:id', component: GameDetailComponent, canActivate: [AuthGuard] },
  { path: '**', redirectTo: '' },
];
