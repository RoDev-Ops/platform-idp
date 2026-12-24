import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { FormFieldBlueprint } from '@backstage/plugin-scaffolder-react/alpha';

const projectRepoPickerFormField = FormFieldBlueprint.make({
  name: 'project-repo-picker',
  params: {
    field: () =>
      import('./ProjectRepoPicker').then(m => m.ProjectRepoPickerField),
  },
});

export const scaffolderFieldsModule = createFrontendModule({
  pluginId: 'scaffolder',
  extensions: [projectRepoPickerFormField],
});
