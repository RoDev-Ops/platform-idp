import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { FormFieldBlueprint } from '@backstage/plugin-scaffolder-react/alpha';

const projectRepoPickerFormField = FormFieldBlueprint.make({
  name: 'project-repo-picker',
  params: {
    field: () =>
      import('./ProjectRepoPicker').then(m => m.ProjectRepoPickerField),
  },
});

const serviceRepoFormField = FormFieldBlueprint.make({
  name: 'service-repo-field',
  params: {
    field: () => import('./ServiceRepoField').then(m => m.ServiceRepoField),
  },
});

export const scaffolderFieldsModule = createFrontendModule({
  pluginId: 'scaffolder',
  extensions: [projectRepoPickerFormField, serviceRepoFormField],
});
